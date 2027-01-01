import { THREE, type Game } from '@waica/engine'
import { texture, uniform, uv, vec2, vec4 } from 'three/tsl'
import { screenTriangle } from './viewport-3d-screen'
import { SELECTION_AMBER } from './viewport-selection-gizmos'

type DrawObject = NonNullable<Parameters<THREE.WebGPURenderer['setRenderObjectFunction']>[0]>

/** The original drawables keep their camera, transforms, pose, culling and geometry groups. */
function inSelection(object: THREE.Object3D, roots: ReadonlySet<THREE.Object3D>): boolean {
  if (!(object instanceof THREE.Mesh)) return false
  for (let parent = object.parent; parent; parent = parent.parent) {
    if (roots.has(parent)) return true
  }
  return false
}

/** Flat coverage, retaining only the original material's vertex processing and face selection. */
function coverageOf(source: THREE.Material): THREE.NodeMaterial {
  const material = new THREE.NodeMaterial()
  material.name = 'waica:editor-outline-coverage'
  material.fragmentNode = vec4(1)
  material.depthTest = false
  material.depthWrite = false
  material.fog = false
  material.side = source.side
  if (source instanceof THREE.NodeMaterial) {
    material.positionNode = source.positionNode
    material.vertexNode = source.vertexNode
    material.geometryNode = source.geometryNode
  }
  for (const field of ['displacementMap', 'displacementScale', 'displacementBias']) {
    if (field in source) Object.defineProperty(material, field, { get: (): unknown => Reflect.get(source, field) })
  }
  return material
}

const DIAGONAL = Math.SQRT1_2
const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1], [DIAGONAL, DIAGONAL], [DIAGONAL, -DIAGONAL], [-DIAGONAL, DIAGONAL], [-DIAGONAL, -DIAGONAL]] as const

export function outlineMaterial(mask: THREE.Texture, logicalPixel: THREE.Node<'vec2'>): THREE.NodeMaterial {
  const material = new THREE.NodeMaterial()
  material.transparent = true
  material.depthTest = false
  material.depthWrite = false
  material.fog = false
  const at = uv()
  const center = texture(mask, at)
  let around = center.r
  for (const radius of [1, 2]) {
    for (const [x, y] of DIRECTIONS) {
      around = around.max(center.sample(at.add(logicalPixel.mul(vec2(x * radius, y * radius)))).r)
    }
  }
  material.outputNode = vec4(uniform(new THREE.Color(SELECTION_AMBER)), around.sub(center.r))
  return material
}

/** One mask and one composite for the union of the selected Models, irrespective of scene depth. */
class SelectionOutline {
  private readonly mask = new THREE.RenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })
  private readonly logicalPixel = uniform(new THREE.Vector2()).setName('editorOutlineLogicalPixel')
  private readonly viewport = new THREE.Vector4()
  private readonly clear = new THREE.Color()
  private readonly surface = screenTriangle(outlineMaterial(this.mask.texture, this.logicalPixel))
  private readonly overlay = new THREE.Scene().add(this.surface)
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly materials = new Map<THREE.Material, { version: number; coverage: THREE.NodeMaterial }>()
  private readonly used = new Set<THREE.Material>()
  roots: ReadonlySet<THREE.Object3D> = new Set()

  constructor(private readonly game: Game) {
    // An ordinary scene, not QuadMesh: WebGPU can discard earlier canvas draws at a fullscreen pass.
    this.surface.name = 'waica:editor-outline'
    this.surface.position.z = -0.5
  }

  readonly draw = (renderer: THREE.WebGPURenderer): void => {
    const ratio = renderer.getPixelRatio()
    const { z: width, w: height } = renderer.getViewport(this.viewport).multiplyScalar(ratio).floor()
    if (width < 1 || height < 1) return
    this.mask.setSize(width, height)
    this.logicalPixel.value.set(ratio / width, ratio / height)
    const autoClear = renderer.autoClear
    try {
      this.drawMask(renderer)
      renderer.autoClear = false
      renderer.render(this.overlay, this.camera)
    } finally {
      renderer.autoClear = autoClear
      this.releaseUnusedMaterials()
    }
  }

  private drawMask(renderer: THREE.WebGPURenderer): void {
    const { scene, camera } = this.game
    const { background, backgroundNode, overrideMaterial } = scene
    const { autoClearColor } = renderer
    const target = renderer.getRenderTarget()
    const drawObject = renderer.getRenderObjectFunction()
    const alpha = renderer.getClearAlpha()
    renderer.getClearColor(this.clear)
    try {
      renderer.setRenderTarget(this.mask)
      // Clear in the mask's render pass: a bound target need not be the last framebuffer drawn on WebGL2.
      scene.background = scene.backgroundNode = scene.overrideMaterial = null
      renderer.autoClear = renderer.autoClearColor = true
      renderer.setClearColor(0x000000, 0)
      renderer.setRenderObjectFunction(this.onlySelected(renderer))
      renderer.render(scene, camera)
    } finally {
      renderer.setRenderObjectFunction(drawObject)
      renderer.setClearColor(this.clear, alpha)
      renderer.autoClearColor = autoClearColor
      renderer.setRenderTarget(target)
      scene.background = background
      scene.backgroundNode = backgroundNode
      scene.overrideMaterial = overrideMaterial
    }
  }

  private onlySelected(renderer: THREE.WebGPURenderer): DrawObject {
    return (...draw) => {
      const [object, scene, camera, geometry, source, ...rest] = draw
      if (inSelection(object, this.roots)) renderer.renderObject(object, scene, camera, geometry, this.coverage(source), ...rest)
    }
  }

  private coverage(source: THREE.Material): THREE.NodeMaterial {
    this.used.add(source)
    const kept = this.materials.get(source)
    if (kept?.version === source.version) {
      // three temporarily changes sides when drawing a transmissive material in two passes.
      kept.coverage.side = source.side
      return kept.coverage
    }
    kept?.coverage.dispose()
    const coverage = coverageOf(source)
    this.materials.set(source, { coverage, version: source.version })
    return coverage
  }

  private releaseUnusedMaterials(): void {
    for (const [source, { coverage }] of this.materials) {
      if (this.used.has(source)) continue
      coverage.dispose()
      this.materials.delete(source)
    }
    this.used.clear()
  }

  dispose(): void {
    this.mask.dispose()
    this.surface.geometry.dispose()
    this.surface.material.dispose()
    this.releaseUnusedMaterials()
  }
}

export function outlineSelection(game: Game) {
  let outline: SelectionOutline | null = null
  return (roots: ReadonlySet<THREE.Object3D> | null): void => {
    if (roots?.size) {
      outline ??= new SelectionOutline(game)
      outline.roots = roots
      game.drawEditOverlay = outline.draw
    } else if (outline) {
      game.drawEditOverlay = null
      outline.dispose()
      outline = null
    }
  }
}
