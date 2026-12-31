// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { SceneCameraJson } from './camera.js'
import { Component } from './component.js'
import { Collider } from './components/collider.js'
import type { Entity } from './entity.js'
import { FrameDepthOfField } from './frame-depth-of-field.js'
import type { Game } from './game.js'
import type { SceneEntityJson } from './scene.js'
import { registryOf, scene3d } from './test-game-3d.js'
import { MOMENTS, Once, once, useStepInterpolationEnvironment, type Point } from './test-step-interpolation.js'
import { between, driftOf, EXACT, gap, Mover, onDraw, play3d, poseIn, type Frame3d, type Show3d } from './test-step-interpolation-3d.js'
import { defined } from './test-support.js'

// Issue #464, ADR 0071: the camera of a 3D frame drawn between two steps, and
// what goes to another place at once, which is drawn there on the next frame.

useStepInterpolationEnvironment()

const FAR = 100

const HERO: SceneEntityJson = { name: 'Hero', components: [{ type: 'Mover', props: { move: [0.3, 0, -0.2] } }, { type: 'Once' }] }
const LAMP: SceneEntityJson = { name: 'Lamp', parent: 'Hero', position: [1, 0, 0] }
/** Turns 10 degrees a step while its Action is held. */
const ORBIT: SceneCameraJson = { kind: 'perspective', follow: 'Hero', orbitSpeed: 600 }

const open = (camera: SceneCameraJson, components: Parameters<typeof play3d>[1] = {}): Promise<Show3d> =>
  play3d({ entities: [HERO, LAMP], camera }, { Once, ...components }, { bindings: { look_right: ['KeyE'] } })

const spreadOf = (values: readonly number[]): number => Math.max(...values) - Math.min(...values)

describe('a camera on the character it follows', () => {
  it.each([
    { way: 'as both advance', key: 'KeyZ', turn: 0, spread: 1e-4 },
    // The camera goes straight from one step to the next, not along its orbit (ADR 0071).
    { way: 'but for about half a pixel as it turns 10 degrees a step', key: 'KeyE', turn: 10, spread: 0.6 },
  ])('keeps it in the same place of the screen $way', async ({ key, turn, spread }) => {
    const { game, frames } = await open(ORBIT)
    const hero = defined(game.find('Hero'))
    window.dispatchEvent(new KeyboardEvent('keydown', { code: key }))
    frames(12)
    const places: Point[] = []
    onDraw(() => places.push(defined(game.worldToScreen(hero.position))))

    const shown = frames(48)

    expect(places).toHaveLength(48)
    expect(spreadOf(places.map(({ x }) => x))).toBeLessThan(spread)
    expect(spreadOf(places.map(({ y }) => y))).toBeLessThan(spread)
    for (const frame of shown) {
      expect(driftOf(frame, 'camera').drift).toBeLessThan(EXACT)
      const [from, to] = [poseIn(frame.before, 'camera'), poseIn(frame.last, 'camera')]
      expect(THREE.MathUtils.radToDeg(from.quaternion.angleTo(to.quaternion))).toBeCloseTo(turn, 0)
    }
  })

  it('shakes over its place between the two steps', async () => {
    const { game, frames } = await open(ORBIT)
    const { camera } = game
    if (!(camera instanceof THREE.PerspectiveCamera)) throw new Error('expected a perspective camera')
    game.cameraEffects.shake({ intensity: 1, seconds: 10 })
    frames(6)

    for (let count = 0; count < 24; count += 1) {
      const { drawn, before, last, fraction } = defined(frames(1)[0])
      const { shake } = game.cameraEffects.state
      const perUnit = (2 * game.cameraRig.lookDistance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / game.view
      const { position, quaternion } = between(poseIn(before, 'camera'), poseIn(last, 'camera'), fraction)
      position.add(new THREE.Vector3(shake.x * perUnit, shake.y * perUnit, 0).applyQuaternion(quaternion))
      expect(Math.abs(shake.x) + Math.abs(shake.y)).toBeGreaterThan(0)
      expect(gap(poseIn(drawn, 'camera'), { position, quaternion })).toBeLessThan(EXACT)
    }
  })
})

it('focuses on the aim as drawn when an orbit shortens against a wall between steps', async () => {
  const wall: SceneEntityJson = {
    name: 'Wall', position: [3, 1, 3.25], components: [{ type: 'Collider', props: { size: [3, 6, 0.5] } }],
  }
  const camera: SceneCameraJson = { ...ORBIT, yaw: 0, pitch: 0, distance: 6, lookHeight: 1 }
  const { game, frames } = await play3d({ entities: [HERO, wall], camera }, { Collider, Once })
  game.post.depthOfField = {}
  const adopt = vi.spyOn(FrameDepthOfField.prototype, 'adopt')
  const samples = Array.from({ length: 35 }, () => {
    const { drawn, fraction } = defined(frames(1)[0])
    const { position, quaternion } = poseIn(drawn, 'camera')
    const look = poseIn(drawn, 'Hero').position.clone().add(new THREE.Vector3(0, 1, 0))
    const expected = look.sub(position).dot(new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion))
    return { fraction, expected, last: game.cameraRig.lookDistance, filter: adopt.mock.lastCall?.[0].distance }
  })
  adopt.mockRestore()
  const midway = defined(samples.find(({ fraction, expected, last }) => last < 6 && fraction > 0 && fraction < 1 && expected - last > 0.2))
  expect(midway.filter).toBeCloseTo(midway.expected, 6)
})

/** Moves and turns the scene's camera itself, past a quarter turn. */
class Crane extends Component {
  static override componentName = 'Crane'
  override onUpdate(): void {
    const { camera } = this.game
    camera.position.x += 0.4
    camera.rotation.y += 0.3
  }
}

const STILL: SceneCameraJson = { kind: 'perspective', position: [0, 0, 10], target: [0, 0, 0] }

describe('a camera that the game moves itself', () => {
  /** What the game reads of the camera after each frame. */
  async function readingsWith(interpolate: boolean): Promise<unknown[]> {
    const { game, frames } = await play3d({ entities: [{ name: 'Rig', components: [{ type: 'Crane' }] }], camera: STILL }, { Crane }, { interpolate })
    game.cameraEffects.shake({ intensity: 0.5, seconds: 0.2 })
    return Array.from({ length: 48 }, () => {
      frames(1)
      const { position, quaternion, rotation, matrixWorldInverse } = game.camera
      return [position.toArray(), quaternion.toArray(), rotation.toArray(), matrixWorldInverse.toArray()]
    })
  }

  it('is drawn between the two steps', async () => {
    const { frames } = await play3d({ entities: [{ name: 'Rig', components: [{ type: 'Crane' }] }], camera: STILL }, { Crane })
    frames(6)
    for (const frame of frames(24)) {
      const { drift, travel } = driftOf(frame, 'camera')
      expect(drift).toBeLessThan(EXACT)
      expect(travel).toBeCloseTo(0.7, 6)
    }
  })

  it('goes back to the very numbers it had', async () => {
    expect(await readingsWith(true)).toEqual(await readingsWith(false))
  })

  it('cuts to its new place with placeSceneCamera', async () => {
    const { game, frames } = await open(STILL)
    frames(31)
    once(game, () => {
      game.camera.position.x = FAR
      game.camera.rotation.y = 2
      game.placeSceneCamera()
    })
    const shown = frames(12).map(({ drawn }) => poseIn(drawn, 'camera'))
    expect([...new Set(shown.map(({ position }) => position.x))]).toEqual([0, FAR])
    expect([...new Set(shown.map(({ quaternion }) => quaternion.y))]).toEqual([0, Math.sin(1)])
  })
})

/** Whether something is drawn on neither side of a jump from near the origin to `FAR`. */
const isBetween = (x: number): boolean => x > 40 && x < FAR - 2

const xOf = (shown: readonly Frame3d[], name: string): number[] => shown.map(({ drawn }) => poseIn(drawn, name).position.x)

/** Goes far and turns, and says that it is a teleport or not. */
function jump(entity: Entity, says: boolean): void {
  entity.position.x = FAR
  entity.node.rotation.y = 3
  if (says) entity.markTeleport()
}

/** Plays until `work`, given to `when`, has run and some more, and returns every frame since it was given. */
function framesAround({ game, frames }: Show3d, when: (game: Game, work: () => void) => void, work: () => void): Frame3d[] {
  frames(31)
  when(game, work)
  return frames(12)
}

describe('a cut', () => {
  it.each(MOMENTS)('draws a teleport and the camera that orbits it at the new place at once, $moment', async ({ when }) => {
    const show = await open(ORBIT)
    const shown = framesAround(show, when, () => jump(defined(show.game.find('Hero')), true))

    for (const name of ['Hero', 'Lamp', 'camera']) {
      const places = xOf(shown, name)
      expect(places.filter(isBetween)).toEqual([])
      expect(places.at(-1)).toBeGreaterThan(FAR - 2)
    }
    const turns = shown.map(({ drawn }) => poseIn(drawn, 'Hero').quaternion.angleTo(new THREE.Quaternion()))
    expect(turns.filter((turn) => turn > EXACT && turn < 3 - EXACT)).toEqual([])
    expect(turns.at(-1)).toBeCloseTo(3, 6)
  })

  it('is not made for a jump that the game does not say is a teleport', async () => {
    const show = await open(ORBIT)
    const shown = framesAround(show, once, () => jump(defined(show.game.find('Hero')), false))
    for (const name of ['Hero', 'camera']) expect(xOf(shown, name).filter(isBetween)).not.toEqual([])
  })
})

describe('something new', () => {
  it('is drawn at its place from the first frame, a spawn', async () => {
    const show = await open(ORBIT)
    const shown = framesAround(show, once, () => {
      const shot = show.game.spawn('Shot')
      shot.position.x = FAR
      shot.add(Mover, { move: [0.6, 0, 0] })
    })
    const flown = xOf(shown.filter(({ drawn }) => drawn.Shot), 'Shot')
    expect(flown.length).toBeGreaterThan(6)
    expect(flown.filter((x) => x < FAR)).toEqual([])
  })

  it('is drawn at its place from the first frame, a loaded scene and its camera', async () => {
    const { game, frames } = await open(ORBIT)
    const room = scene3d([{ name: 'Table', position: [28, 0, 5] }], {}, { kind: 'perspective', position: [30, 5, 0], target: [28, 0, 5] })
    game.registerSceneCatalog({ scenes: { room }, registry: registryOf({}) })
    frames(31)
    once(game, () => game.loadSceneByName('room'))

    const shown = frames(12).filter(({ drawn }) => drawn.Table)

    expect(shown.length).toBeGreaterThan(6)
    for (const { drawn } of shown) {
      expect(poseIn(drawn, 'camera').position.toArray()).toEqual([30, 5, 0])
      expect(poseIn(drawn, 'Table').position.toArray()).toEqual([28, 0, 5])
    }
  })
})
