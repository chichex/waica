// A flat surface that reflects what the game chooses (issue #553, ADR 0091). three's reflector() keeps the mirrored
// camera and draws into its target, ahead of the picture, and the material of the game only reads that texture.
import { reflector, texture, viewportUV } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { Model } from './components/model.js'
import { ParticleEmitter3D } from './components/particle-emitter-3d.js'
import type { Entity } from './entity.js'
import { recordRenders, type FramePass, type FrameStep } from './frame-passes.js'
import type { Game } from './game.js'
import { frustumOf, isShown } from './in-view.js'
import { ownerOf } from './pointer-raycast.js'
import { adoptBackgroundColor } from './render-output.js'
import { sceneDrainsOf, type SceneDrain } from './scene-drains.js'

/** The reflection is drawn at half the size of the canvas each way. */
const RESOLUTION_SCALE = 0.5

/** The reflection of a flat surface, which `createReflection3d` gives. */
export interface Reflection3d {
  /**
   * What the surface reflects at the pixel being drawn, for the material of the game to read, in linear color. Read
   * somewhere else, as for waves, it is `node.sample(viewportUV.flipX().add(offset))`.
   */
  readonly node: THREE.TextureNode<'vec4'>
  /** Shows `entity` and what hangs from it. On a reflection with no choice it starts one, with that entity alone. */
  add(entity: Entity): void
  /** Takes `entity` out of the choice; with no choice it does nothing. */
  remove(entity: Entity): void
  /** Frees it before its scene does: it is drawn no more and `node` reads an empty texture. Calling it again does nothing. */
  dispose(): void
}

type DrawObject = NonNullable<Parameters<THREE.WebGPURenderer['setRenderObjectFunction']>[0]>

/** What three's reflector reads of the frame it draws for. */
interface MirrorFrame {
  readonly scene: THREE.Scene
  readonly camera: THREE.Camera
  readonly renderer: THREE.WebGPURenderer
  /** What it hides while it draws: the material that holds the reflection. */
  readonly material: { visible: boolean }
}

/** What three 0.187's reflector draws with, which @types/three leaves out. */
interface MirrorDrawer {
  updateBefore(frame: MirrorFrame): unknown
}

function isMirrorDrawer(node: object): node is MirrorDrawer {
  return 'updateBefore' in node && typeof node.updateBefore === 'function'
}

/** What one draw of a reflection takes. */
interface MirroredView {
  readonly game: Game
  /** The camera of the reflector: what three draws with any other one, in the middle of it, is not filtered. */
  readonly mirrored: THREE.Camera
  readonly surface: THREE.Object3D
  readonly chosen: ReadonlySet<Entity> | null
  /** The same for every reflection drawn in one frame. */
  readonly frame: object
}

/** A view that is there to be drawn: the camera of the game it mirrors, and the target it is drawn into. */
interface ReadyView {
  readonly view: MirroredView
  readonly camera: THREE.Camera
  readonly drawnInto: THREE.RenderTarget
}

/** What in the scene draws for an entity, and which of it are particles. */
interface SceneOwners {
  readonly owners: ReadonlyMap<THREE.Object3D, Entity>
  readonly emitters: ReadonlyMap<THREE.Object3D, ParticleEmitter3D>
}

/** The node of each entity, and what of it hangs from the scene instead: the ground of heights of its Model and its particles. */
function sceneOwners(entities: readonly Entity[]): SceneOwners {
  const owners = new Map<THREE.Object3D, Entity>()
  const emitters = new Map<THREE.Object3D, ParticleEmitter3D>()
  for (const entity of entities) {
    owners.set(entity.node, entity)
    for (const component of entity.components) {
      if (component instanceof Model && component.root) owners.set(component.root, entity)
      if (!(component instanceof ParticleEmitter3D) || !component.particleMesh) continue
      owners.set(component.particleMesh, entity)
      emitters.set(component.particleMesh, component)
    }
  }
  return { owners, emitters }
}

const NO_OWNERS: SceneOwners = { owners: new Map(), emitters: new Map() }
/** What the reflections of one frame share, by the frame. */
const ownersOfFrames = new WeakMap<object, SceneOwners>()

/** The owners, walked once in a frame; not at all for a reflection of everything with no particles to turn. */
function ownersFor({ game: { entities }, chosen, frame }: MirroredView): SceneOwners {
  if (!chosen && !entities.some((entity) => entity.has(ParticleEmitter3D))) return NO_OWNERS
  let owned = ownersOfFrames.get(frame)
  if (!owned) {
    owned = sceneOwners(entities)
    ownersOfFrames.set(frame, owned)
  }
  return owned
}

/** Whether the entity, or any that it hangs from, was chosen. */
function isChosen(entity: Entity | null, chosen: ReadonlySet<Entity>): boolean {
  for (let at = entity; at; at = at.parent) if (chosen.has(at)) return true
  return false
}

function hangsUnder(object: THREE.Object3D, ancestor: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) if (at === ancestor) return true
  return false
}

/** Whether the reflection draws an object: never its own surface, always the background and, with a choice, what draws for the chosen. */
function isReflected(object: THREE.Object3D, { surface, chosen }: Pick<MirroredView, 'surface' | 'chosen'>, { owners }: SceneOwners): boolean {
  // What three draws of its own, as the mesh of a background, hangs from nothing.
  if (!object.parent) return true
  if (hangsUnder(object, surface)) return false
  return !chosen || isChosen(ownerOf(object, owners), chosen)
}

/**
 * Runs `draw`, three's drawing of the mirrored view, with only what the reflection takes. Particles face the camera
 * that draws them: those that go in turn to the mirrored one, and back to the game's once it is drawn.
 */
function drawChosen(renderer: THREE.WebGPURenderer, view: MirroredView, draw: () => void): void {
  const owned = ownersFor(view)
  const turned = new Set<ParticleEmitter3D>()
  const previous = renderer.getRenderObjectFunction()
  const drawObject: DrawObject = previous ?? renderer.renderObject.bind(renderer)
  renderer.setRenderObjectFunction((...args) => {
    const [object, , camera] = args
    // A render nested in this one, as the prefiltering of an environment map, draws as it would anywhere.
    if (camera !== view.mirrored) {
      drawObject(...args)
      return
    }
    if (!isReflected(object, view, owned)) return
    const emitter = owned.emitters.get(object)
    if (emitter) {
      emitter.turn(view.mirrored)
      turned.add(emitter)
    }
    drawObject(...args)
  })
  try {
    draw()
  } finally {
    renderer.setRenderObjectFunction(previous)
    for (const emitter of turned) emitter.turn(view.game.camera)
  }
}

/**
 * Runs `draw` with the background color of the scene as linear values. A Game keeps there what the canvas stores, sRGB
 * (`canvasBackground`), and a target that is read as a texture holds linear colors.
 */
function overLinearBackground(scene: THREE.Scene, linear: THREE.Color, draw: () => void): void {
  const { background } = scene
  if (!(background instanceof THREE.Color)) {
    draw()
    return
  }
  adoptBackgroundColor(linear, background)
  scene.background = linear
  try {
    draw()
  } finally {
    scene.background = background
  }
}

/** The camera of the game as three is going to draw from it: three fits it to the Render Backend in a render, and none ran yet. */
function fittedCamera({ camera }: Game, renderer: THREE.WebGPURenderer): THREE.Camera {
  if (camera.coordinateSystem !== renderer.coordinateSystem) {
    camera.coordinateSystem = renderer.coordinateSystem
    camera.updateProjectionMatrix()
  }
  camera.updateMatrixWorld()
  return camera
}

/** One reflection: its choice, the node that materials read and what draws it ahead of each picture. */
class SceneReflection implements Reflection3d, SceneDrain {
  /**
   * What `node` reads while this reflection draws, so a surface that reads it never reads the target being drawn. It is
   * a render target's texture, because three tells which way up to read a texture by that.
   */
  private readonly blank = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType })
  readonly node = texture(this.blank.texture, viewportUV.flipX())
  /** Never in a material: it keeps the mirrored camera and its target. */
  private readonly mirror = reflector({ resolutionScale: RESOLUTION_SCALE, bounces: false })
  /** Null until the game chooses: everything shows. An empty choice shows no entity. */
  private chosen: Set<Entity> | null
  /** three hides the material that holds the reflection; the surface is left out by object instead, so this one is on no mesh. */
  private readonly standIn = { visible: true }
  private readonly linear = new THREE.Color()
  private readonly box = new THREE.Box3()
  private isSurfaceChecked = false
  private isDisposed = false

  constructor(private readonly game: Game, private readonly surface: Entity, entities?: Iterable<Entity>) {
    this.chosen = entities === undefined ? null : new Set(entities)
    const { target } = this.mirror
    target.name = 'waica:reflection'
    // three mirrors across the target's own Z: turned to the entity's Y, which a `plane` shape faces.
    target.rotation.x = -Math.PI / 2
    surface.node.add(target)
  }

  add(entity: Entity): void {
    this.chosen ??= new Set()
    this.chosen.add(entity)
  }

  remove(entity: Entity): void {
    this.chosen?.delete(entity)
  }

  /** On each Simulation Step: lets go of the chosen that were destroyed, and ends with its surface. */
  advanceDrain(): boolean {
    for (const entity of this.chosen ?? []) if (!entity.alive) this.chosen?.delete(entity)
    return this.surface.alive
  }

  drawBeforePicture(renderer: THREE.WebGPURenderer, frame: object): void {
    const ready = this.readyView(renderer, frame)
    if (ready) this.draw(renderer, ready)
  }

  recordBeforePicture(renderer: THREE.WebGPURenderer, frame: object): FramePass[] {
    const ready = this.readyView(renderer, frame)
    if (!ready) return []
    const steps: FrameStep[] = []
    const read = this.node.value
    recordRenders(renderer, steps, () => this.draw(renderer, ready))
    // Nothing was drawn: `node` goes on reading what it read.
    this.node.value = read
    const owned = ownersFor(ready.view)
    const draws = (object: THREE.Object3D): boolean => isReflected(object, ready.view, owned)
    return steps.flatMap((step) => (typeof step === 'function' ? [] : [{ ...step, draws }]))
  }

  /** What this frame draws of the reflection, with the mirror set for it; null with nothing to draw. */
  private readyView(renderer: THREE.WebGPURenderer, frame: object): ReadyView | null {
    // A frame recorded to be compiled asks this tasks later: the game may have disposed it meanwhile.
    if (this.isDisposed) return null
    this.checkSurface()
    const camera = fittedCamera(this.game, renderer)
    const surface = this.surfaceInView(camera)
    if (!surface) return null
    const { reflector: base, target } = this.mirror
    target.updateWorldMatrix(true, false)
    const mirrored = base.getVirtualCamera(camera)
    mirrored.layers.mask = camera.layers.mask
    const drawnInto = base.getRenderTarget(mirrored)
    // three shares what it builds for a material among targets with the same attachments, and the one of an HDR frame
    // without MSAA has those of this one: the stencil keeps them apart, so no material is built twice in a frame.
    drawnInto.stencilBuffer = true
    return { view: { game: this.game, mirrored, surface, chosen: this.chosen, frame }, camera, drawnInto }
  }

  private draw(renderer: THREE.WebGPURenderer, { view, camera, drawnInto }: ReadyView): void {
    this.node.value = this.blank.texture
    try {
      drawChosen(renderer, view, () => this.drawMirrored(renderer, camera))
    } finally {
      this.node.value = drawnInto.texture
    }
  }

  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true
    sceneDrainsOf(this.game).remove(this)
    this.node.value = this.blank.texture
    this.mirror.target.removeFromParent()
    this.mirror.dispose()
    this.blank.dispose()
  }

  /** Warns, at its first draw, of a surface with no Model: by then whoever made it had the chance to give it one. */
  private checkSurface(): void {
    if (this.isSurfaceChecked) return
    this.isSurfaceChecked = true
    const { alive, name } = this.surface
    if (alive && !this.surface.get(Model)) console.warn(`[waica] "${name}": a reflection needs a surface with a Model; it reflects nothing without one`)
  }

  /** The root of the surface's Model when `camera` has it in view; null when there is nothing to draw a reflection for. */
  private surfaceInView(camera: THREE.Camera): THREE.Object3D | null {
    const root = this.surface.alive ? this.surface.get(Model)?.root : null
    if (!root || !isShown(root)) return null
    root.updateWorldMatrix(true, true)
    this.box.setFromObject(root)
    return !this.box.isEmpty() && frustumOf(camera).intersectsBox(this.box) ? root : null
  }

  /** three's own drawing of the mirrored view, which it leaves out when the camera is behind the surface. */
  private drawMirrored(renderer: THREE.WebGPURenderer, camera: THREE.Camera): void {
    const drawer: object = this.mirror.reflector
    if (!isMirrorDrawer(drawer)) throw new Error('three\'s reflector has no updateBefore (Three 0.187).')
    const { scene } = this.game
    overLinearBackground(scene, this.linear, () => {
      drawer.updateBefore({ scene, camera, renderer, material: this.standIn })
    })
  }
}

/**
 * The reflection of a flat surface in a 3D scene, for a material of the game's to read: a mirror, or a puddle. The
 * plane goes through the origin of `surface`, an entity with a `Model`, and faces its +Y, as a `plane` shape does. It
 * is drawn once in a frame, before the picture, and only while the surface is in view and the camera on its front
 * side. Without `entities` everything shows; with them, those and what hangs from them, over the background of the
 * scene, lit, shadowed and fogged as in the picture. It goes with the scene, and with its surface.
 */
export function createReflection3d(game: Game, surface: Entity, entities?: Iterable<Entity>): Reflection3d {
  if (game.space !== '3d') console.warn(`[waica] "${surface.name}": a reflection needs a 3D scene; it is ignored`)
  const reflection = new SceneReflection(game, surface, entities)
  sceneDrainsOf(game).add(reflection, true)
  return reflection
}
