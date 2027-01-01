// @vitest-environment happy-dom
// A Game's shadow maps keep what stands still (ADR 0090): what each of its frames draws into them.
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { GltfModelBackend } from './assets/model-backend.js'
import { Animator } from './components/animator.js'
import { Model } from './components/model.js'
import { PointLight } from './components/point-light.js'
import { SpotLight } from './components/spot-light.js'
import { Sun } from './components/sun.js'
import type { Game } from './game.js'
import type { GameOptions } from './game-options.js'
import { createReflection3d } from './reflection-3d.js'
import { loadScene, type SceneEntityJson, type SceneShadowsJson } from './scene.js'
import { StateMachine } from './state/state-machine.js'
import { STILL_AFTER } from './still-casters.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { meshesUnder, ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { giveCoordinateSystem } from './test-reflection-3d.js'
import { rigEntity, serveRig } from './test-rig.js'
import { renderFrame, stepFrame } from './test-sprite-batches.js'
import { drawnMeshes, drawShadowMap, opsByName, watchShadows, type ShadowOp } from './test-still-shadows.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

type Kind = 'Sun' | 'PointLight' | 'SpotLight'

const REGISTRY = registryOf({ Model, Sun, PointLight, SpotLight, Animator, StateMachine })
const KINDS: Kind[] = ['Sun', 'PointLight', 'SpotLight']
const LIT = KINDS.flatMap((kind) => [{ kind, maxLights: undefined }, { kind, maxLights: 2 }])

function lightEntity(kind: Kind, name = 'Light', x = 0): SceneEntityJson {
  const props = kind === 'Sun' ? {} : { intensity: 10, distance: 20 }
  return { name, position: kind === 'SpotLight' ? [x, 6, 0] : [x, 3, 3], components: [{ type: kind, props }] }
}

const box = (name: string, x: number): SceneEntityJson => ({ name, position: [x, 0, 0], components: [{ type: 'Model', props: { shape: 'box' } }] })

/** The shadow nodes that three would draw now: those of every light that asks for a map, each once. */
function nodesToDraw(game: Game): THREE.ShadowNode[] {
  const nodes = new Set<THREE.ShadowNode>()
  for (const entity of game.entities) {
    const light = (entity.get(Sun) ?? entity.get(PointLight) ?? entity.get(SpotLight))?.light
    if (!light?.castShadow) continue
    light.shadow.shadowNode?.traverse((node) => {
      if (node instanceof THREE.ShadowNode) nodes.add(node)
    })
  }
  // A shared map with no owner is not drawn, as three reads `autoUpdate`.
  return [...nodes].filter((node) => (node as unknown as { shadow: THREE.LightShadow }).shadow.autoUpdate)
}

interface Stage {
  readonly game: Game
  /** Runs one frame, one with no Simulation Step by default, and answers what it did to the maps. */
  frame(run?: (game: Game) => void): ShadowOp[]
  /** The names of the entities whose meshes a frame drew into some map. */
  drawn(run?: (game: Game) => void): string[]
  /** Renders the frames after which what does not change counts as still. */
  settle(): void
}

async function stage(entities: SceneEntityJson[], shadows: SceneShadowsJson = {}, options: Partial<GameOptions> = {}): Promise<Stage> {
  const { game } = await ready3dGame(undefined, undefined, options)
  loadScene(game, scene3d(entities, { shadows }), REGISTRY)
  const renderer = lastFakeRenderer()
  const ops = watchShadows(renderer, (scene, camera) => {
    for (const node of nodesToDraw(game)) drawShadowMap(node, { renderer, scene, camera })
  })
  const frame = (run = renderFrame): ShadowOp[] => {
    ops.length = 0
    run(game)
    return [...ops]
  }
  const nameOf = (mesh: THREE.Object3D): string =>
    defined(game.entities.find((entity) => meshesUnder(entity.node).some((own) => own === mesh)), 'the entity of a mesh').name
  const settle = (): void => {
    for (let count = 0; count < STILL_AFTER; count += 1) frame()
  }
  return { game, frame, drawn: (run) => [...new Set(drawnMeshes(frame(run)).map(nameOf))].sort(), settle }
}

/** A wall and a floor stone under one light, after the frames it takes to know that they stand still. */
async function settled(kind: Kind, maxLights?: number): Promise<Stage> {
  const place = await stage([lightEntity(kind), box('Wall', 0), box('Stone', 1.5)], maxLights === undefined ? {} : { maxLights })
  expect(place.drawn()).toEqual(['Stone', 'Wall'])
  place.settle()
  return place
}

const entityOf = (game: Game, name: string) => defined(game.find(name), name)
const meshOf = (game: Game, name: string) => defined(meshesUnder(entityOf(game, name).node)[0], `the mesh of ${name}`)

const CHANGES: [string, (game: Game) => void, string[]][] = [
  ['something moves', (game) => { entityOf(game, 'Wall').position.x += 0.25 }, ['Stone', 'Wall']],
  ['something appears', (game) => { game.spawn('Door').add(Model, { shape: 'box' }) }, ['Door', 'Stone', 'Wall']],
  ['something changes', (game) => { meshOf(game, 'Wall').material = new THREE.MeshStandardMaterial() }, ['Stone', 'Wall']],
  ['something is hidden', (game) => { entityOf(game, 'Wall').node.visible = false }, ['Stone']],
  ['something goes away', (game) => { entityOf(game, 'Wall').destroy() }, ['Stone']],
  ['the layers of the camera change', (game) => { game.camera.layers.enable(2) }, ['Stone', 'Wall']],
]

describe.each(LIT)('a still scene under a $kind, with maxLights $maxLights', ({ kind, maxLights }) => {
  it('draws no caster again', async () => {
    const place = await settled(kind, maxLights)

    expect([place.frame(), place.frame()]).toEqual([[], []])
  })

  it.each(CHANGES)('draws its casters again in the next frame once %s', async (_name, change, drawn) => {
    const place = await settled(kind, maxLights)

    change(place.game)

    expect(place.drawn()).toEqual(drawn)
  })
})

it('draws the map again once the turn of a bone moves a rigid piece that hangs from it (issue #566)', async () => {
  serveRig()
  const charm = { ...box('Charm', 0), parent: 'Hero', bone: 'leg.L' }
  const place = await stage([lightEntity('SpotLight'), rigEntity('Hero'), charm], {}, { models: new GltfModelBackend() })
  await place.game.assets.ready()
  place.frame(stepFrame)
  place.settle()
  // The first step lays what stands still under the skinned rig, which never does.
  place.frame(stepFrame)
  expect(place.drawn(stepFrame)).not.toContain('Charm')

  defined(entityOf(place.game, 'Hero').get(Animator)).setBoneTurn('leg.L', [0, 0, 0.5])

  expect(place.drawn(stepFrame)).toContain('Charm')
})

describe.each(LIT.filter(({ kind }) => kind !== 'Sun'))('a still $kind, with maxLights $maxLights', ({ kind, maxLights }) => {
  it.each([
    ['moves', (game: Game) => { entityOf(game, 'Light').position.x += 0.25 }],
    ['changes its range', (game: Game) => { defined(entityOf(game, 'Light').get(PointLight) ?? entityOf(game, 'Light').get(SpotLight)).distance = 12 }],
  ])('draws its casters again once it %s', async (_name, change) => {
    const place = await settled(kind, maxLights)

    change(place.game)

    expect(place.drawn()).toEqual(['Stone', 'Wall'])
    place.frame()
    expect(place.frame()).toEqual([])
  })
})

it('draws no still caster again for what moves in the Simulation Steps alone, in the frames between them either', async () => {
  const place = await settled('SpotLight')
  const door = place.game.spawn('Door')
  door.add(Model, { shape: 'box' })
  place.game.onUpdate(() => { door.position.x += 0.05 })
  // The first frame with the door lays what stands still under it.
  place.frame(stepFrame)

  const drawn = [renderFrame, renderFrame, stepFrame, renderFrame, renderFrame, stepFrame].map((run) => place.drawn(run))

  expect(drawn).toEqual(drawn.map(() => ['Door']))
})

it('leaves a shadow node that the game gave the Sun in its place', async () => {
  const place = await stage([lightEntity('Sun'), box('Wall', 0)])
  const light = defined(defined(entityOf(place.game, 'Light').get(Sun)).light)
  const own = new THREE.ShadowNode(light, light.shadow)
  place.game.shadows.quality = 'off'
  renderFrame(place.game)
  light.shadow.shadowNode = own
  place.game.shadows.quality = 'medium'
  renderFrame(place.game)

  expect(light.shadow.shadowNode).toBe(own)
})

it('draws the map of the Sun whole while the camera moves, as it follows it', async () => {
  const place = await settled('Sun')

  for (const step of [1, 2]) {
    place.game.camera.position.x += step
    const ops = place.frame()
    expect(ops.map((op) => op.kind)).toEqual(['draw'])
  }
})

it('draws the map of the Sun whole, framed anew, once its direction or shadowMaxDistance changes in play', async () => {
  const place = await settled('Sun')
  const sun = defined(entityOf(place.game, 'Light').get(Sun))
  const camera = defined(sun.light).shadow.camera
  const framing = (): number[] => [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements]
  const changes = [
    () => { sun.direction = [1, -1, 0] },
    () => { sun.shadowMaxDistance = 12 },
  ]

  for (const change of changes) {
    const before = framing()
    change()
    const ops = place.frame(stepFrame)

    expect(opsByName(ops)).toEqual([expect.stringMatching(/^draw:/)])
    const cast = new Set(drawnMeshes(ops))
    for (const name of ['Wall', 'Stone']) expect(cast).toContain(meshOf(place.game, name))
    expect(framing()).not.toEqual(before)
    // And what stands still is kept again.
    place.settle()
    expect(place.frame()).toEqual([])
  }
})

it('draws what stands still of the next light into the shared map it takes over', async () => {
  const place = await stage([lightEntity('PointLight'), lightEntity('PointLight', 'Other', 2), box('Wall', 0)], { maxLights: 1 })
  place.frame()
  place.settle()
  expect(place.frame()).toEqual([])

  entityOf(place.game, 'Light').destroy()

  expect(place.drawn(stepFrame)).toEqual(['Wall'])
})

it.each(KINDS)('draws the map of a %s once in a frame that two cameras draw', async (kind) => {
  const place = await stage([lightEntity(kind), box('Wall', 0)])
  const renderer = lastFakeRenderer()
  const mirror = new THREE.PerspectiveCamera()
  mirror.position.set(0, 2, 10)
  const ops = watchShadows(renderer, (scene, camera) => {
    for (const view of [camera, mirror]) for (const node of nodesToDraw(place.game)) drawShadowMap(node, { renderer, scene, camera: view })
  })

  renderFrame(place.game)

  // The one light of the scene has one map: no face of it is drawn twice.
  const faces = ops.flatMap((op) => (op.kind === 'draw' ? [op.face] : []))
  expect(faces.length).toBeGreaterThan(0)
  expect(new Set(faces).size).toBe(faces.length)
})

/** Draws the maps in the middle of each render of a reflection too, as three would, and counts those renders. */
function watchReflection(game: Game): { renders: number } {
  const renderer = lastFakeRenderer()
  giveCoordinateSystem(renderer)
  const watched = fakeRendering.onRender
  const reflection = { renders: 0 }
  fakeRendering.onRender = (scene, camera) => {
    // The target of a reflection has a stencil, and no other does.
    if ((renderer.renderTarget as THREE.RenderTarget | null)?.stencilBuffer !== true) {
      watched?.(scene, camera)
      return
    }
    reflection.renders += 1
    const render = { renderer, scene: scene as THREE.Scene, camera: camera as unknown as THREE.Camera }
    // As three does before it draws.
    render.scene.updateMatrixWorld()
    for (const node of nodesToDraw(game)) drawShadowMap(node, render)
  }
  return reflection
}

it.each(KINDS)('draws the map of a %s once in a frame with a reflection, with what the reflection leaves out (issue #553)', async (kind) => {
  const puddle: SceneEntityJson = { name: 'Puddle', position: [0, -2, 0], components: [{ type: 'Model', props: { shape: 'plane', size: 6 } }] }
  const place = await stage([lightEntity(kind), puddle, box('Wall', 0), box('Stone', 1.5)])
  createReflection3d(place.game, entityOf(place.game, 'Puddle'), [entityOf(place.game, 'Wall')])
  const reflection = watchReflection(place.game)

  const ops = place.frame()

  expect(reflection.renders).toBe(1)
  const faces = ops.flatMap((op) => (op.kind === 'draw' ? [op.face] : []))
  // A PointLight's map has six faces, and every other one.
  expect(faces).toHaveLength(kind === 'PointLight' ? 6 : 1)
  const cast = new Set(drawnMeshes(ops))
  for (const name of ['Puddle', 'Wall', 'Stone']) expect(cast).toContain(meshOf(place.game, name))

  place.settle()
  expect(place.frame()).toEqual([])
  expect(reflection.renders).toBeGreaterThan(1)
})

it('draws the shadow of the moment for a draw made from onFrame, and its own for the frame of the engine', async () => {
  const place = await settled('SpotLight')
  const mirror = new THREE.PerspectiveCamera()
  const stop = place.game.onFrame(() => { lastFakeRenderer().render(place.game.scene, mirror) })

  expect(place.frame().map((op) => op.kind)).toEqual(['draw', 'draw'])
  expect(place.frame().map((op) => op.kind)).toEqual(['draw', 'draw'])
  stop()
  place.frame()
  expect(place.frame()).toEqual([])
})
