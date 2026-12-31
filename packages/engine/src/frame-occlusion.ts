import SSAONode from 'three/addons/tsl/display/SSAONode.js'
import {
  abs, exp, float, floor, Fn, normalFlat, perspectiveDepthToViewZ, positionView, reference, texture, uniform, uv, vec2, vec4,
  viewportUV,
} from 'three/tsl'
import * as THREE from 'three/webgpu'
import type { GameCamera } from './camera-projection.js'
import { FrameQuad } from './frame-quad.js'
import { castsOcclusion, occludedContext } from './render-output.js'
import type { AmbientOcclusionEffect } from './scene-render-options.js'

/** What a frame is shaded for: the scene, the camera it is drawn from and the size in pixels it is drawn at. */
export interface OccludedView {
  readonly scene: THREE.Scene
  readonly camera: GameCamera
  readonly width: number
  readonly height: number
}

type DrawObject = NonNullable<Parameters<THREE.WebGPURenderer['setRenderObjectFunction']>[0]>
type Float = THREE.Node<'float'>

/** The occlusion is computed at half the size the scene is drawn at. */
const half = (size: number): number => Math.max(1, Math.round(size / 2))

/** Samples point by point: the occlusion of one surface never blends with the depth of another. */
const NEAREST = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter } as const

/** The four half-size texels around a pixel, as steps from the one up and left of it. */
const AROUND = [[0, 0], [1, 0], [0, 1], [1, 1]] as const

/** The weight of no occlusion at all: what a pixel takes when none of the texels around it is of its own surface. */
const UNSHADED = 1e-3

/**
 * three's SSAONode over the depth and the normals of `surfaces`, drawn at the
 * size they have, which already is half the frame's. Its samples follow a
 * pattern fixed on the screen and its own blur, which stops at the edges,
 * takes the grain out, so a still camera shows a still image with no history
 * of frames. What it changes in three's node, for the reasons FrameBloom has:
 * its size follows the frame and not the canvas, and it is drawn on every
 * draw of the engine, not once per browser frame.
 */
class SurfaceOcclusion extends SSAONode {
  constructor(private readonly surfaces: THREE.RenderTarget, depth: THREE.DepthTexture, lens: THREE.PerspectiveCamera) {
    // With a UV of their own, three does not multiply every read by the matrix of the texture.
    super(texture(depth, uv()), texture(surfaces.texture, uv()), lens)
    this.updateBeforeType = THREE.NodeUpdateType.RENDER
    this.resolutionScale = 1
  }

  /** three calls it before each draw with the canvas's size, which is not the frame's under a fixed resolution. */
  override setSize(): void {
    super.setSize(this.surfaces.width, this.surfaces.height)
  }
}

/**
 * Draws a surface's normal, in view space: the one of its triangles, not of
 * its vertices, so a flat wall never shades itself. It has no lights, so
 * drawing with it draws no shadow map.
 */
function createSurfaceMaterial(): THREE.NodeMaterial {
  const material = new THREE.NodeMaterial()
  material.outputNode = vec4(normalFlat, 1)
  material.fog = false
  return material
}

/** Writes the occlusion of each half-size texel beside its depth, for one read to take both. */
function createShadeMaterial(occlusion: SurfaceOcclusion, depth: THREE.DepthTexture, lens: THREE.PerspectiveCamera): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial()
  const viewZ = perspectiveDepthToViewZ(texture(depth, uv()).r, reference('near', 'float', lens), reference('far', 'float', lens))
  material.fragmentNode = vec4(occlusion, viewZ, 0, 1)
  material.depthTest = false
  material.depthWrite = false
  return material
}

/**
 * The occlusion at the pixel being drawn: the texels around it in the
 * half-size `shade`, each counting by how near its depth is to the pixel's
 * own, so the shade of a wall never leaks onto the character in front of it.
 * It lies between 0 and 1, as every texel does.
 */
function occlusionHere(shade: THREE.Texture, size: THREE.Node<'vec2'>, { radius, blurSharpness }: SurfaceOcclusion): Float {
  return Fn(() => {
    const at = viewportUV.mul(size).sub(0.5).toVar()
    const first = floor(at).toVar()
    const along = at.sub(first).toVar()
    const sum = float(UNSHADED).toVar()
    const weights = float(UNSHADED).toVar()
    for (const [x, y] of AROUND) {
      const texel = texture(shade, first.add(vec2(x + 0.5, y + 0.5)).div(size))
      const share = (x === 1 ? along.x : along.x.oneMinus()).mul(y === 1 ? along.y : along.y.oneMinus())
      const apart = abs(texel.g.sub(positionView.z)).div(radius)
      const weight = share.mul(exp(apart.mul(blurSharpness).negate())).toVar()
      sum.addAssign(texel.r.mul(weight))
      weights.addAssign(weight)
    }
    return sum.div(weights)
  })()
}

/** What cuts a surface out: three copies its alpha map and alpha test to the material that overrides it, not its color map. */
interface CutoutMaterial {
  readonly alphaTest: number
  readonly map?: THREE.Texture | null
}

/**
 * The ambient occlusion of a 3D scene (issue #451, ADR 0066): soft shade in
 * corners and contacts, in the Ambient Light and the Environment Light alone.
 * `compute` draws the depth and the normals of the scene's surfaces at half
 * the frame's size and occludes them; `shade` then draws the scene with that
 * occlusion inside its materials. Built the first time a frame has one.
 */
export class FrameOcclusion {
  private readonly depth = new THREE.DepthTexture(1, 1)
  private readonly surfaces = new THREE.RenderTarget(1, 1, { ...NEAREST, type: THREE.HalfFloatType, depthTexture: this.depth })
  /** The occlusion in red and the depth it belongs to in green, as a distance along the view. */
  private readonly shaded = new THREE.RenderTarget(1, 1, { ...NEAREST, type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false })
  /** The lens of the camera of each frame: the game may change cameras, and three's node keeps the one it was built with. */
  private readonly lens = new THREE.PerspectiveCamera()
  private readonly occlusion = new SurfaceOcclusion(this.surfaces, this.depth, this.lens)
  private readonly size = uniform(new THREE.Vector2(1, 1))
  private readonly surfaceMaterial = createSurfaceMaterial()
  private readonly quad = new FrameQuad(createShadeMaterial(this.occlusion, this.depth, this.lens))
  /** What a surface with no cutout is drawn with. */
  private readonly whole = vec4(0, 0, 0, 1)
  private readonly cutouts = new WeakMap<THREE.Texture, THREE.Node<'vec4'>>()
  private readonly context: THREE.WebGPURenderer['contextNode']

  constructor(private readonly renderer: THREE.WebGPURenderer) {
    this.context = occludedContext(renderer, occlusionHere(this.shaded.texture, this.size, this.occlusion))
  }

  /** Computes the occlusion of a frame before it is drawn, and binds again the target that was bound. */
  compute({ scene, camera, width, height }: OccludedView, { intensity, radius }: AmbientOcclusionEffect): void {
    const { renderer, occlusion } = this
    const frame = renderer.getRenderTarget()
    this.resize(half(width), half(height))
    occlusion.intensity.value = intensity
    occlusion.radius.value = radius
    try {
      this.drawSurfaces(scene, camera)
      this.adoptLens(camera)
      renderer.setRenderTarget(this.shaded)
      this.quad.render(renderer)
    } finally {
      renderer.setRenderTarget(frame)
    }
  }

  /**
   * Runs `draw`, the scene's, with the last occlusion computed over the
   * Ambient Light of its materials. three builds a material again when the
   * renderer's `contextNode` is another one than it was built with: that is
   * how the first frame drawn here, and the first one drawn outside again,
   * take the occlusion in and out of every material.
   */
  shade(draw: () => void): void {
    const { renderer } = this
    const own = renderer.contextNode
    renderer.contextNode = this.context
    try {
      draw()
    } finally {
      renderer.contextNode = own
    }
  }

  dispose(): void {
    this.surfaces.dispose()
    this.shaded.dispose()
    this.occlusion.dispose()
    this.surfaceMaterial.dispose()
    this.quad.dispose()
  }

  private resize(width: number, height: number): void {
    this.surfaces.setSize(width, height)
    this.shaded.setSize(width, height)
    this.size.value.set(width, height)
  }

  /** Every surface the camera sees, on any of its layers, as its normal and its depth. */
  private drawSurfaces(scene: THREE.Scene, camera: GameCamera): void {
    const { renderer } = this
    const override = scene.overrideMaterial
    const drawObject = renderer.getRenderObjectFunction()
    scene.overrideMaterial = this.surfaceMaterial
    renderer.setRenderObjectFunction(this.drawSurface)
    renderer.setRenderTarget(this.surfaces)
    try {
      renderer.render(scene, camera)
    } finally {
      renderer.setRenderObjectFunction(drawObject)
      scene.overrideMaterial = override
    }
  }

  /** One object of `drawSurfaces`: three gives it the skeleton and the instances, and this the sides and the cutout it is drawn with. */
  private readonly drawSurface: DrawObject = (...draw) => {
    const [object, , , , material] = draw
    if ((object as Partial<THREE.Mesh>).isMesh !== true || !castsOcclusion(material)) return
    this.surfaceMaterial.side = material.side
    this.surfaceMaterial.colorNode = this.cutoutOf(material)
    this.renderer.renderObject(...draw)
  }

  private cutoutOf({ alphaTest, map }: CutoutMaterial): THREE.Node<'vec4'> {
    if (alphaTest === 0 || !map) return this.whole
    let cutout = this.cutouts.get(map)
    if (!cutout) {
      cutout = vec4(0, 0, 0, texture(map).a)
      this.cutouts.set(map, cutout)
    }
    return cutout
  }

  /** After the scene was drawn from `camera`: that is when three fits its matrices to the Render Backend. */
  private adoptLens({ projectionMatrix, projectionMatrixInverse, near, far }: GameCamera): void {
    this.lens.projectionMatrix.copy(projectionMatrix)
    this.lens.projectionMatrixInverse.copy(projectionMatrixInverse)
    this.lens.near = near
    this.lens.far = far
  }
}
