// A shadow map draws again only what moved (issue #549, ADR 0090): it wraps the render of three's shadow node and
// decides, for each face of the map, whether to draw all of it, only what moves over what stands still, or nothing.
import * as THREE from 'three/webgpu'
import { frustumOf } from './in-view.js'
import { copyShadowDepth, type DepthCopyRenderer } from './shadow-renderer.js'
import { inShadowView, StillCasters, type Caster } from './still-casters.js'

type DrawObject = (object: THREE.Object3D, ...rest: unknown[]) => void
type Keep = (object: THREE.Object3D) => boolean

/** What a shadow pass uses of three's renderer. */
export interface ShadowPassRenderer extends DepthCopyRenderer {
  autoClear: boolean
  readonly shadowMap: { readonly transmitted?: boolean }
  render(scene: THREE.Scene, camera: THREE.Camera): void
  clear(...buffers: boolean[]): void
  setRenderTarget(target: THREE.RenderTarget | null, face?: number): void
  getActiveCubeFace(): number
  getRenderObjectFunction(): DrawObject | null
  setRenderObjectFunction(draw: DrawObject | null): void
}

export interface ShadowFrame {
  readonly renderer: ShadowPassRenderer
  readonly scene: THREE.Scene
}

/** What three 0.187's shadow node has and @types/three leaves out. */
interface DrawingNode {
  readonly shadow: THREE.LightShadow
  readonly shadowMap: THREE.RenderTarget | null
  renderShadow(frame: ShadowFrame): void
}

function isDrawingNode(node: object): node is DrawingNode {
  return 'renderShadow' in node && typeof node.renderShadow === 'function' && 'shadow' in node
}

/** One face of a map while three is about to draw it. */
interface FacePass {
  readonly renderer: ShadowPassRenderer
  readonly camera: THREE.Camera
  /** The face as three draws it, cleared first; with `keep`, only those objects. */
  clearAndDraw(keep?: Keep): void
  /** The objects that `keep` takes, over what the face holds. */
  drawOver(keep: Keep): void
}

/** What was drawn: from where, and which of what stands still. */
interface Drawing {
  readonly pose: readonly number[]
  readonly stills: readonly number[]
}

interface Held extends Drawing {
  /** Something that moves is drawn in it too. */
  readonly moving: boolean
}

interface Face {
  /** What the map that materials read holds; null when that is not known. */
  read: Held | null
  /** What the map of what stands still holds. */
  kept: Drawing | null
}

/** A shadow map, what is known of each of its faces, and the map of what stands still, made when first needed. */
interface Maps {
  readonly map: THREE.RenderTarget
  readonly faces: Face[]
  still: THREE.RenderTarget | null
}

interface FaceDraw {
  readonly maps: Maps
  readonly face: Face
  readonly index: number
  readonly pass: FacePass
  readonly now: Held
  readonly held: Held | null
  readonly stills: ReadonlySet<THREE.Object3D>
}

/** A map of the same size and depth as `map`, which nothing reads: it is only copied from. */
function stillMapOf(map: THREE.RenderTarget): THREE.RenderTarget {
  const { width, height, depthTexture } = map
  const cube = depthTexture instanceof THREE.CubeDepthTexture
  const still = cube ? new THREE.CubeRenderTarget(width) : new THREE.RenderTarget(width, height)
  still.texture.type = map.texture.type
  const depth = cube ? new THREE.CubeDepthTexture(width) : new THREE.DepthTexture(width, height)
  if (depthTexture) depth.type = depthTexture.type
  // @types/three leaves out that a cube target takes a cube depth texture.
  return Object.assign(still, { depthTexture: depth })
}

const sameNumbers = (one: readonly number[], other: readonly number[]): boolean =>
  one.length === other.length && one.every((value, index) => Object.is(value, other[index]))

const sameDrawing = (one: Drawing, other: Drawing): boolean => sameNumbers(one.pose, other.pose) && sameNumbers(one.stills, other.stills)

function poseOf(camera: THREE.Camera, map: THREE.RenderTarget): number[] {
  return [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements, camera.layers.mask, map.width, map.height]
}

/** What a camera sees of the casters: the still ones, and whether any other is there. */
function viewFrom(casters: readonly Caster[], camera: THREE.Camera) {
  const frustum = frustumOf(camera)
  const stills = new Set<THREE.Object3D>()
  const revisions: number[] = []
  let moving = false
  for (const { object, still, revision } of casters) {
    if (!inShadowView(object, camera, frustum)) continue
    if (still) {
      stills.add(object)
      revisions.push(revision)
    } else moving = true
  }
  return { stills, revisions, moving }
}

/** Puts what stands still in the map that is read, drawing its own map first when that is out of date. */
function layStills({ maps, face, index, pass, now, stills }: FaceDraw): void {
  const still = (maps.still ??= stillMapOf(maps.map))
  if (!face.kept || !sameDrawing(face.kept, now)) {
    face.kept = null
    pass.renderer.setRenderTarget(still, index)
    try {
      pass.clearAndDraw((object) => stills.has(object))
    } finally {
      pass.renderer.setRenderTarget(maps.map, index)
    }
    face.kept = now
  }
  copyShadowDepth(pass.renderer, { from: still, to: maps.map, face: index })
}

/** Leaves the face as it has to be read, with as little drawing as keeps the picture. */
function bringUpToDate(draw: FaceDraw): void {
  const { face, pass, now, held, stills } = draw
  // Something still changed, or the light did: as three draws it.
  if (!held || !sameDrawing(held, now)) {
    pass.clearAndDraw()
    return
  }
  if (now.moving && stills.size > 0) {
    layStills(draw)
    pass.drawOver((object) => !stills.has(object))
    return
  }
  // Nothing moves here and nothing did: the face is right as it is.
  if (!now.moving && !held.moving) return
  // What moved is gone, and its shadow with it.
  if (!now.moving && face.kept && sameDrawing(face.kept, now)) layStills(draw)
  else pass.clearAndDraw()
}

function drawOnly(renderer: ShadowPassRenderer, keep: Keep | undefined, draw: () => void): void {
  if (!keep) {
    draw()
    return
  }
  const inner = renderer.getRenderObjectFunction()
  if (!inner) throw new Error('A shadow pass has no render object function (Three 0.187).')
  renderer.setRenderObjectFunction((object, ...rest) => {
    if (keep(object)) inner(object, ...rest)
  })
  try {
    draw()
  } finally {
    renderer.setRenderObjectFunction(inner)
  }
}

function facePass(renderer: ShadowPassRenderer, camera: THREE.Camera, face: { draw: () => void; clear: () => void }): FacePass {
  return {
    renderer,
    camera,
    clearAndDraw(keep) {
      face.clear()
      drawOnly(renderer, keep, face.draw)
    },
    drawOver(keep) {
      const { autoClear } = renderer
      renderer.autoClear = false
      try {
        drawOnly(renderer, keep, face.draw)
      } finally {
        renderer.autoClear = autoClear
      }
    },
  }
}

function replace<T extends object, K extends keyof T>(target: T, key: K, value: T[K]): () => void {
  const own = Object.getOwnPropertyDescriptor(target, key)
  target[key] = value
  return () => {
    if (own) Object.defineProperty(target, key, own)
    else Reflect.deleteProperty(target, key)
  }
}

/**
 * Runs `draw`, three's drawing of a map, and hands each of its renders from `camera` to `face`. A clear before a render,
 * as a PointLight's map has for each face, waits until it is known that the face is drawn again.
 */
function interceptFaces(renderer: ShadowPassRenderer, camera: THREE.Camera, map: { draw: () => void; face: (pass: FacePass) => void }): void {
  const render = renderer.render.bind(renderer)
  const clear = renderer.clear.bind(renderer)
  let inside = false
  let owed = false
  const onClear = (...buffers: boolean[]): void => {
    if (inside) clear(...buffers)
    else owed = true
  }
  const onRender = (scene: THREE.Scene, from: THREE.Camera): void => {
    if (inside || from !== camera) {
      render(scene, from)
      return
    }
    inside = true
    const clearOwed = owed ? () => clear() : () => {}
    try {
      map.face(facePass(renderer, camera, { draw: () => render(scene, from), clear: clearOwed }))
    } finally {
      inside = false
      owed = false
    }
  }
  const restores = [replace(renderer, 'clear', onClear), replace(renderer, 'render', onRender)]
  try {
    map.draw()
  } finally {
    for (const restore of restores) restore()
  }
}

/** What one shadow node keeps between its draws. */
class StillShadow {
  private drawnIn: number | null = null
  private held: Maps | null = null

  constructor(private readonly node: DrawingNode, private readonly casters: StillCasters) {}

  render(frame: ShadowFrame, draw: () => void): void {
    const current = this.casters.current
    // A draw of the game's own, as from `onFrame`: all of it, as things may move before the engine's draw.
    if (current === null) {
      this.forget()
      draw()
      return
    }
    // However many cameras draw the scene in a frame, the map is drawn for the first.
    if (this.drawnIn === current) return
    this.drawnIn = current
    interceptFaces(frame.renderer, this.node.shadow.camera, { draw, face: (pass) => this.drawFace(frame.scene, pass) })
  }

  private forget(): void {
    this.held?.faces.forEach((face) => {
      face.read = null
    })
  }

  private drawFace(scene: THREE.Scene, pass: FacePass): void {
    const map = this.node.shadowMap
    const census = this.casters.census(scene)
    // Transmitted shadows read the color of the map too, which is not copied.
    if (!map || census.whole || pass.renderer.shadowMap.transmitted === true) {
      this.forget()
      pass.clearAndDraw()
      return
    }
    const maps = this.mapsOf(map)
    const index = pass.renderer.getActiveCubeFace()
    const face = (maps.faces[index] ??= { read: null, kept: null })
    const { stills, revisions, moving } = viewFrom(census.casters, pass.camera)
    const now: Held = { pose: poseOf(pass.camera, map), stills: revisions, moving }
    const held = face.read
    face.read = null
    bringUpToDate({ maps, face, index, pass, now, held, stills })
    face.read = now
  }

  /** What is known of `map`, forgotten and freed when the map is: resized, or gone with its node. */
  private mapsOf(map: THREE.RenderTarget): Maps {
    if (this.held?.map === map) return this.held
    const held: Maps = { map, faces: [], still: null }
    const free = (): void => {
      map.removeEventListener('dispose', free)
      held.still?.dispose()
      if (this.held === held) this.held = null
    }
    map.addEventListener('dispose', free)
    this.held = held
    return held
  }
}

/** Makes a shadow node draw only what it has to. */
export function keepStillShadow(node: THREE.ShadowNode, casters: StillCasters): void {
  if (!isDrawingNode(node)) throw new Error('3D shadow node has no compatible renderShadow (Three 0.187).')
  const still = new StillShadow(node, casters)
  const draw = node.renderShadow.bind(node)
  node.renderShadow = (frame) => still.render(frame, () => draw(frame))
}

type CastingLight = THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight

/** The still shadows of a Game: its frames, and the shadow nodes that keep what does not move. */
export class StillShadows {
  private readonly casters = new StillCasters()
  private readonly planar = new Map<CastingLight, THREE.ShadowNode>()

  openFrame(): void {
    this.casters.openFrame()
  }

  closeFrame(): void {
    this.casters.closeFrame()
  }

  readonly keep = (node: THREE.ShadowNode): void => keepStillShadow(node, this.casters)

  /** Gives a casting light with a flat map a node that keeps it; three would make one of its own. A game's node stays. */
  install(light: CastingLight, casting: boolean): void {
    if (!casting || light instanceof THREE.PointLight || light.shadow.shadowNode !== undefined) return
    const node = new THREE.ShadowNode(light, light.shadow)
    this.keep(node)
    light.shadow.shadowNode = node
    this.planar.set(light, node)
  }

  remove(light: CastingLight): void {
    const node = this.planar.get(light)
    if (!node) return
    this.planar.delete(light)
    if (light.shadow.shadowNode === node) light.shadow.shadowNode = undefined
    node.dispose()
  }
}
