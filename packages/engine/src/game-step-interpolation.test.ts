// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import { ParticleEmitter } from './components/particle-emitter.js'
import { Solid } from './components/solid.js'
import type { Game } from './game.js'
import type { GameOptions } from './game-options.js'
import { projectIsometric } from './projection.js'
import { RUNTIME_BRIDGE_SYMBOL, type RuntimeBridge } from './runtime-bridge.js'
import type { SceneJson } from './scene.js'
import { resolveSolidAxis } from './solid-axis.js'
import { fakeRendering } from './test-renderer.js'
import {
  atStepEnd,
  drawnAt,
  near,
  play,
  pointOf,
  STEP_PER_FRAME,
  tightCamera,
  travels,
  useStepInterpolationEnvironment,
  type Point,
  type Shot,
} from './test-step-interpolation.js'
import { defined } from './test-support.js'

// Issue #411: with GameOptions.interpolate, a 2D frame is drawn between the
// last two Simulation Steps, and only the picture knows. What cuts instead
// of sweeping is in game-step-interpolation-cuts.test.ts, and what is drawn
// with an entity in game-step-interpolation-attached.test.ts. A 3D scene has its
// own, game-step-interpolation-3d.test.ts.

useStepInterpolationEnvironment()

afterEach(() => {
  Reflect.deleteProperty(globalThis, RUNTIME_BRIDGE_SYMBOL)
})

const RUN: SceneJson = {
  waicaScene: 3,
  camera: tightCamera(),
  entities: [
    { name: 'Hero', components: [{ type: 'Runner', props: { dx: 0.6, dy: 0.3 } }] },
    { name: 'Rock', position: [2, 1] },
  ],
}

const hero = drawnAt('Hero')

it.each([
  { view: 'orthogonal', render: {}, step: { x: 0.6, y: 0.3 }, scale: 1 },
  { view: 'isometric', render: { projection: 'isometric' as const }, step: projectIsometric(0.6, 0.3), scale: 1 },
  { view: 'orthogonal', render: {}, step: { x: 0.6, y: 0.3 }, scale: 0.25 },
])('moves a runner and the camera on it the same distance on every 144 Hz frame ($view, time scale $scale)', async ({ render, step, scale }) => {
  const show = await play({ ...RUN, render })
  show.game.time.scale = scale
  // Past the first two steps, which take 20 frames at 0.25.
  show.frames(24)

  const shots = show.frames(144)

  const travel = STEP_PER_FRAME * scale
  const even = shots.slice(1).map(() => near({ x: step.x * travel, y: step.y * travel }))
  expect(travels(shots, hero)).toEqual(even)
  expect(travels(shots, (shot) => shot.camera)).toEqual(even)
})

/** Turns and changes its depth as it goes. */
class Tumbler extends Component {
  static override componentName = 'Tumbler'
  override onUpdate(): void {
    const { position, node } = this.entity
    position.x += 0.6
    position.z += 0.1
    node.rotation.z += 0.3
  }
}

it('draws the rotation and the z of the last step: a 2D scene only moves in x and y between two', async () => {
  const show = await play({ waicaScene: 3, entities: [{ name: 'Hero', components: [{ type: 'Tumbler' }] }] }, { Tumbler })
  const { node } = defined(show.game.find('Hero'))
  const drawn: unknown[] = []
  const shoot = fakeRendering.onRender
  fakeRendering.onRender = (scene, camera) => {
    shoot?.(scene, camera)
    drawn.push([node.position.z, node.quaternion.toArray(), node.rotation.toArray()])
  }
  for (let count = 0; count < 24; count += 1) {
    show.frames(1)
    expect(drawn.at(-1)).toEqual([node.position.z, node.quaternion.toArray(), node.rotation.toArray()])
  }
  expect(node.position.z).toBeGreaterThan(0.5)
})

/** Walks between the walls, turning at each one. */
class Walker extends Component {
  static override componentName = 'Walker'
  private direction = 1
  override onUpdate(): void {
    const { entity } = this
    const previous = entity.position.x
    entity.position.x += 0.37 * this.direction
    const body = (): { x: number; y: number; width: number; height: number } =>
      ({ x: entity.position.x, y: entity.position.y, width: 1, height: 1 })
    if (!resolveSolidAxis({ entity, axis: 'x', previous, body })) return
    this.direction *= -1
    entity.scale.x = this.direction
  }
}

const WALLED: SceneJson = {
  waicaScene: 3,
  camera: { follow: 'Hero', deadzoneWidth: 1, smoothing: 6 },
  entities: [
    { name: 'Hero', components: [{ type: 'Walker' }] },
    { name: 'Lamp', parent: 'Hero', position: [0.5, 0.4], components: [{ type: 'Runner', props: { dy: 0.01 } }] },
    { name: 'Wall', position: [-4, 0], components: [{ type: 'Solid', props: { width: 1, height: 3 } }] },
    { name: 'Cart', position: [3, 0], components: [{ type: 'Runner', props: { dx: 0.013 } }] },
    { name: 'Gate', parent: 'Cart', position: [1, 0], components: [{ type: 'Solid', props: { width: 1, height: 3 } }] },
  ],
}

/** Where everything stands at the end of each step of a two-second run. */
async function stepsOf(options: Partial<GameOptions>): Promise<unknown[]> {
  const show = await play(WALLED, { Walker, Solid }, options)
  const { game } = show
  const steps: unknown[] = []
  game.onUpdate(() => {
    const places = game.entities.map((entity) => [entity.name, entity.position.toArray(), entity.local?.position.toArray()])
    steps.push([places, game.camera.position.toArray()])
  })
  show.frames(288)
  return steps
}

it('gives the same steps with the option on and off', async () => {
  const off = await stepsOf({ interpolate: false })
  expect(off).toHaveLength(119)
  expect(await stepsOf({ interpolate: true })).toEqual(off)
})

it('shows game code the last step only: in onFrame, in a query and after the draw', async () => {
  const show = await play(RUN)
  const { game } = show
  const body = defined(game.find('Hero'))
  let last: Point = { x: 0, y: 0 }
  game.onUpdate(() => {
    last = pointOf(body.position)
  })
  const seen: unknown[] = []
  const read = (): unknown => [pointOf(body.position), pointOf(body.node.position), pointOf(game.camera.position)]
  game.onFrame(() => seen.push(read()))
  show.frames(20)

  let behind = 0
  for (let count = 0; count < 12; count += 1) {
    const [shot] = show.frames(1)
    const exact = [last, last, last]
    expect(seen.at(-1)).toEqual(exact)
    expect(read()).toEqual(exact)
    expect(game.query.nearest(last.x, last.y, { maxDistance: 1e-9 })).toBe(body)
    if (hero(defined(shot)).x < last.x - 0.01) behind += 1
  }
  expect(behind).toBeGreaterThan(6)
})

it('puts everything back when a draw throws', async () => {
  const show = await play(RUN)
  const body = defined(show.game.find('Hero'))
  let last: Point = { x: 0, y: 0 }
  show.game.onUpdate(() => {
    last = pointOf(body.position)
  })
  show.frames(30)
  fakeRendering.onRender = () => {
    expect(body.position.x).toBeLessThan(last.x)
    throw new Error('a lost device')
  }
  expect(() => show.frames(1)).toThrow('a lost device')
  expect([pointOf(body.position), pointOf(show.game.camera.position)]).toEqual([last, last])
})

const SMOKING: SceneJson = {
  ...RUN,
  entities: [
    ...RUN.entities,
    { name: 'Smoke', parent: 'Hero', components: [{ type: 'ParticleEmitter', props: { rate: 20, velocity: [0, 5], lifetime: 5 } }] },
  ],
}

it.each([
  { when: 'between frames', pause: (game: Game) => { game.simulate = false } },
  { when: 'inside a step', pause: (game: Game) => atStepEnd(game, () => { game.simulate = false }) },
])('moves nothing on the screen while the game is paused $when', async ({ pause }) => {
  const show = await play(SMOKING, { ParticleEmitter })
  show.frames(31)
  pause(show.game)
  // Three frames hold a step at least, for the pause that waits for one.
  show.frames(3)
  expect(show.game.simulate).toBe(false)

  const [first, ...rest] = show.frames(6)

  expect(defined(first).fraction).toBeLessThan(1)
  expect(defined(first).particles.length).toBeGreaterThan(0)
  expect(rest).toEqual(rest.map(() => first))
})

it('goes on from the frame it paused on, not from another place', async () => {
  const show = await play(RUN)
  const [last] = show.frames(31).slice(-1)
  show.game.simulate = false
  expect(show.frames(1)).toEqual([last])
})

it.each(['a paused game', 'onFrame'])('draws what stood still, and the camera, exactly where %s puts it', async (from) => {
  const show = await play({ ...RUN, camera: { position: [0, 0] } })
  const { game } = show
  show.frames(31)
  const place = (): void => {
    defined(game.find('Rock')).position.x = 3.3
    game.camera.position.x = 1.7
  }
  if (from === 'onFrame') game.onFrame(place)
  else {
    game.simulate = false
    place()
  }

  for (const shot of show.frames(4)) {
    expect(shot.entities.Rock).toEqual({ x: 3.3, y: 1 })
    expect(shot.camera).toEqual({ x: 1.7, y: 0 })
  }
})

it('keeps what an onFrame hook adds to a node of an isometric scene', async () => {
  const isometric: SceneJson = { ...RUN, render: { projection: 'isometric' } }
  const plain = (await play(isometric)).frames(24)
  const show = await play(isometric)
  const body = defined(show.game.find('Hero'))
  show.game.onFrame(() => {
    body.node.position.y += 2
  })

  const lifted = show.frames(24)

  expect(lifted.map(hero)).toEqual(plain.map(hero).map(({ x, y }) => near({ x, y: y + 2 })))
  expect(body.node.position.y).toBe(projectIsometric(body.position.x, body.position.y).y + 2)
})

/** Whether every frame draws the Hero and the camera on the last step, moving meanwhile. */
function expectExact(game: Game, frames: () => readonly Omit<Shot, 'particles'>[]): void {
  const body = defined(game.find('Hero'))
  const start = body.position.x
  for (let count = 0; count < 12; count += 1) {
    for (const shot of frames()) {
      expect(shot.entities.Hero).toEqual(pointOf(body.position))
      expect(shot.camera).toEqual(pointOf(game.camera.position))
      expect(shot.fraction).toBe(1)
    }
  }
  expect(body.position.x).toBeGreaterThan(start)
}

it.each([
  { where: 'without the option', options: { interpolate: false }, scene: RUN, editing: false },
  { where: 'in the editor’s edit mode', options: {}, scene: RUN, editing: true },
])('draws the last step exactly $where', async ({ options, scene, editing }) => {
  const show = await play(scene, {}, options)
  show.game.editing = editing
  expectExact(show.game, () => show.frames(1))
})

it('draws the last step exactly in a Run Session, stepped and in real time', async () => {
  const registered: RuntimeBridge[] = []
  Object.defineProperty(globalThis, RUNTIME_BRIDGE_SYMBOL, {
    configurable: true,
    value: { protocolVersion: 1, register: (bridge: RuntimeBridge) => registered.push(bridge), unregister: () => {} },
  })
  const show = await play(RUN)
  const { game } = show
  const bridge = defined(registered[0])
  const drawn: Omit<Shot, 'particles'>[] = []
  const shoot = fakeRendering.onRender
  fakeRendering.onRender = (scene, camera) => {
    shoot?.(scene, camera)
    const { x, y } = defined(game.find('Hero')).node.position
    drawn.push({ entities: { Hero: { x, y } }, camera: pointOf(camera.position), fraction: game.stepFraction })
  }

  expectExact(game, () => {
    bridge.control({ operation: 'step' })
    return drawn.splice(0)
  })
  bridge.control({ operation: 'resume' })
  expectExact(game, () => show.frames(1))
})
