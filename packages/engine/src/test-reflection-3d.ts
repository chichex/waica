// Test support for the reflections (issue #553), excluded from builds: three's own reflector() runs over the fake
// renderer, which here projects the scene as three does and records what each render was asked to draw.
import * as THREE from 'three/webgpu'
import type { SceneCameraJson } from './camera.js'
import { Model } from './components/model.js'
import { ParticleEmitter3D } from './components/particle-emitter-3d.js'
import { PointLight } from './components/point-light.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import type { GameOptions } from './game-options.js'
import { frustumOf } from './in-view.js'
import { loadScene, type SceneEntityJson, type SceneJson, type SceneRenderJson } from './scene.js'
import { fakeRendering, lastFakeRenderer, type FakeWebGPURenderer } from './test-renderer.js'
import { ready3dGame, registryOf, scene3d } from './test-game-3d.js'
import { renderFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

/** Above the ground and in front of the origin, looking down at it. */
export const MIRROR_CAMERA: SceneCameraJson = { kind: 'perspective', position: [0, 5, 10], target: [0, 0, 0], fov: 60 }

export const REFLECTION_REGISTRY = registryOf({ Model, ParticleEmitter3D, PointLight })

/** A flat surface of side 6 on the ground, or what `props` make of its Model. */
export const puddle = (name = 'Puddle', props: Record<string, unknown> = {}): SceneEntityJson =>
  ({ name, components: [{ type: 'Model', props: { shape: 'plane', size: 6, ...props } }] })

export const boxAt = (name: string, x: number, y = 1): SceneEntityJson =>
  ({ name, position: [x, y, 0], components: [{ type: 'Model', props: { shape: 'box' } }] })

/** An emitter that holds one still particle from its first step. */
export const flameAt = (name: string, x: number, y = 1): SceneEntityJson => ({
  name,
  position: [x, y, 0],
  components: [{ type: 'ParticleEmitter3D', props: { rate: 60, capacity: 1, overflow: 'drop-new', lifetime: 60 } }],
})

/** One render as three would run it. */
export interface Render {
  readonly scene: THREE.Object3D
  readonly camera: THREE.Camera
  readonly target: THREE.RenderTarget | null
  readonly background: unknown
  readonly drawn: THREE.Object3D[]
}

type Draw = (...draw: unknown[]) => void

/** What three adds to what it draws for a background that is not a color: a mesh that hangs from nothing. */
export const BACKDROP = Object.assign(new THREE.Mesh(), { name: 'Background.mesh', frustumCulled: false })

function isDrawable(object: THREE.Object3D): object is THREE.Mesh {
  return object instanceof THREE.Mesh
}

function project(object: THREE.Object3D, camera: THREE.Camera, visit: (mesh: THREE.Mesh) => void): void {
  if (!object.visible) return
  if (isDrawable(object) && object.layers.test(camera.layers) && (!object.frustumCulled || object.intersectsFrustum(frustumOf(camera)))) visit(object)
  for (const child of object.children) project(child, camera, visit)
}

/** A reflection asks the renderer how its Render Backend lays out clip space, which the fake one does not say by itself. */
export function giveCoordinateSystem(renderer: FakeWebGPURenderer): void {
  Object.defineProperty(renderer, 'coordinateSystem', { configurable: true, value: THREE.WebGPUCoordinateSystem })
}

/**
 * Records every render from here on, each object going through the render object function as in three, the backdrop
 * first; `look` is told each object as it is drawn.
 */
export function watchRenders(renderer: FakeWebGPURenderer, look: (object: THREE.Object3D, render: Render) => void = () => {}): Render[] {
  giveCoordinateSystem(renderer)
  const renders: Render[] = []
  let current: Render | undefined
  const drawOne = (...draw: unknown[]): void => {
    const [object, ...rest] = draw as [THREE.Object3D, ...unknown[]]
    object.onBeforeRender(...([renderer, ...rest.slice(0, 5)] as unknown as Parameters<THREE.Object3D['onBeforeRender']>))
    const render = defined(current, 'a render')
    render.drawn.push(object)
    look(object, render)
  }
  renderer.renderObject = drawOne
  fakeRendering.onRender = (world, eye) => {
    const scene = world as THREE.Scene
    const camera = eye as unknown as THREE.Camera
    const outer = current
    const render: Render = { scene, camera, target: renderer.renderTarget as THREE.RenderTarget | null, background: scene.background, drawn: [] }
    renders.push(render)
    current = render
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    const draw: Draw = renderer.renderObjectFunction ?? drawOne
    const visit = (mesh: THREE.Mesh): void => draw(mesh, scene, camera, mesh.geometry, mesh.material, null)
    visit(BACKDROP)
    project(scene, camera, visit)
    current = outer
  }
  return renders
}

/** The name of the entity that an object draws for, of the object itself without one. */
export function nameOf(game: Game, object: THREE.Object3D): string {
  const owner = game.entities.find((entity) => drawsFor(entity, object))
  return owner?.name ?? object.name
}

function drawsFor(entity: Entity, object: THREE.Object3D): boolean {
  const roots: (THREE.Object3D | undefined | null)[] = [entity.node, entity.get(Model)?.root, entity.get(ParticleEmitter3D)?.particleMesh]
  for (let at: THREE.Object3D | null = object; at; at = at.parent) if (roots.includes(at)) return true
  return false
}

/** The names of what a render drew, each once, the backdrop apart. */
export function drawnNames(game: Game, render: Render): string[] {
  return [...new Set(render.drawn.filter((object) => object !== BACKDROP).map((object) => nameOf(game, object)))].sort()
}

/** The renders of the scene from a mirrored camera: the targets of a reflection have a stencil, and no other does. */
export const reflectionsIn = (renders: readonly Render[]): Render[] => renders.filter((render) => render.target?.stencilBuffer === true)

export interface ReflectionStage {
  readonly game: Game
  readonly renderer: FakeWebGPURenderer
  /** Runs one frame, one with no Simulation Step by default, and answers its renders. */
  frame(run?: (game: Game) => void): Render[]
  /** The names of what the one reflection of a frame drew. */
  reflected(run?: (game: Game) => void): string[]
  entity(name: string): Entity
}

export interface StageOptions {
  readonly render?: SceneRenderJson
  readonly camera?: SceneCameraJson
  readonly game?: Partial<GameOptions>
  readonly scene?: Partial<SceneJson>
  readonly look?: (object: THREE.Object3D, render: Render) => void
}

/** A ready Game with the entities loaded, seen from above. */
export async function reflectionStage(entities: SceneEntityJson[], options: StageOptions = {}): Promise<ReflectionStage> {
  const { game } = await ready3dGame(undefined, undefined, options.game)
  loadScene(game, { ...scene3d(entities, options.render, options.camera ?? MIRROR_CAMERA), ...options.scene }, REFLECTION_REGISTRY)
  const renderer = lastFakeRenderer()
  const renders = watchRenders(renderer, options.look)
  const frame = (run = renderFrame): Render[] => {
    renders.length = 0
    run(game)
    return [...renders]
  }
  return {
    game,
    renderer,
    frame,
    reflected: (run) => {
      const reflections = reflectionsIn(frame(run))
      if (reflections.length !== 1) throw new Error(`expected one reflection in the frame, got ${reflections.length}`)
      return drawnNames(game, defined(reflections[0], 'a reflection'))
    },
    entity: (name) => defined(game.find(name), name),
  }
}
