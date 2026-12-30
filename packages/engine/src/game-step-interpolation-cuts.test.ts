// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import type { SceneJson } from './scene.js'
import {
  atStepEnd,
  drawnAt,
  near,
  play,
  Runner,
  STEP_PER_FRAME,
  tightCamera,
  travels,
  useStepInterpolationEnvironment,
  type Point,
  type Show,
  type Shot,
} from './test-step-interpolation.js'
import { defined } from './test-support.js'

// Issue #411: what goes to another place at once is drawn there on the next
// frame, with no frame in between.

useStepInterpolationEnvironment()

const FAR = 100

/** Runs `work` once, in the component updates of the next step: before the camera moves. */
class Once extends Component {
  static override componentName = 'Once'
  work: (() => void) | null = null
  override onUpdate(): void {
    const { work } = this
    this.work = null
    work?.()
  }
}

const RUN: SceneJson = {
  waicaScene: 3,
  camera: tightCamera(),
  entities: [
    { name: 'Hero', components: [{ type: 'Runner', props: { dx: 0.6 } }, { type: 'Once' }] },
    { name: 'Lamp', parent: 'Hero', position: [1, 0] },
    { name: 'Rock', position: [0, 3] },
  ],
}

const once = (game: Game, work: () => void): void => {
  defined(defined(game.find('Hero')).get(Once)).work = work
}

const cameraOf = (shot: Shot): Point => shot.camera

/** Whether something is drawn on neither side of a jump from near the origin to `FAR`. */
const isBetween = ({ x }: Point): boolean => x > 40 && x < FAR - 2

/** Plays until `work`, given to `when`, has run and some more, and returns every frame since it was given. */
function shotsAround(show: Show, when: (game: Game, work: () => void) => void, work: () => void): Shot[] {
  show.frames(31)
  when(show.game, work)
  return show.frames(12)
}

function jump(entity: Entity, says: boolean): void {
  entity.position.x = FAR
  if (says) entity.markTeleport()
}

const MOMENTS = [
  { moment: 'in a component’s update', when: once },
  { moment: 'in the host’s update, after the camera moved', when: atStepEnd },
  { moment: 'between frames', when: (_game: Game, work: () => void) => work() },
]

it.each(MOMENTS)('draws a teleport and the camera that follows it at the new place at once, $moment', async ({ when }) => {
  const show = await play(RUN, { Once })
  const shots = shotsAround(show, when, () => jump(defined(show.game.find('Hero')), true))

  for (const place of [drawnAt('Hero'), drawnAt('Lamp'), cameraOf]) {
    expect(shots.map(place).filter(isBetween)).toEqual([])
    expect(place(defined(shots.at(-1))).x).toBeGreaterThanOrEqual(FAR)
  }
})

it('sweeps for a step when the game does not say it is a teleport', async () => {
  const show = await play(RUN, { Once })
  const shots = shotsAround(show, once, () => jump(defined(show.game.find('Hero')), false))
  expect(shots.map(drawnAt('Hero')).filter(isBetween)).not.toEqual([])
})

it('cuts the camera that follows a child of what teleports', async () => {
  const show = await play({ ...RUN, camera: tightCamera('Lamp') }, { Once })
  const shots = shotsAround(show, once, () => jump(defined(show.game.find('Hero')), true))
  expect(shots.map(cameraOf).filter(isBetween)).toEqual([])
  expect(cameraOf(defined(shots.at(-1))).x).toBeGreaterThan(FAR)
})

it('keeps the camera even while what it follows is attached and detached', async () => {
  const show = await play(RUN, { Once })
  const { game } = show
  const [hero, rock] = [defined(game.find('Hero')), defined(game.find('Rock'))]
  show.frames(31)

  once(game, () => hero.attach(rock))
  const attached = show.frames(12)
  expect(hero.parent).toBe(rock)
  once(game, () => hero.detach())
  const shots = [...attached, ...show.frames(12)]
  expect(hero.parent).toBeNull()

  expect(travels(shots, cameraOf)).toEqual(shots.slice(1).map(() => near({ x: 0.6 * STEP_PER_FRAME, y: 0 })))
})

it('keeps moving evenly what is detached as a root, or attached to the parent it has, on every step', async () => {
  const [hero, lamp, ...others] = RUN.entities
  const show = await play({
    ...RUN,
    entities: [defined(hero), { ...defined(lamp), components: [{ type: 'Runner', props: { dx: 0.1 } }] }, ...others],
  }, { Once })
  const { game } = show
  const [root, child] = [defined(game.find('Hero')), defined(game.find('Lamp'))]
  game.onUpdate(() => {
    root.detach()
    child.attach(root)
  })
  show.frames(31)

  const shots = show.frames(24)

  const evenly = (x: number): unknown[] => shots.slice(1).map(() => near({ x: x * STEP_PER_FRAME, y: 0 }))
  expect(travels(shots, drawnAt('Hero'))).toEqual(evenly(0.6))
  expect(travels(shots, drawnAt('Lamp'))).toEqual(evenly(0.7))
})

it('draws a spawn at its place from the first frame', async () => {
  const show = await play(RUN, { Once })
  const shots = shotsAround(show, once, () => {
    const shot = show.game.spawn('Shot')
    shot.position.x = FAR
    shot.add(Runner, { dx: 0.6 })
  })
  const flown = shots.filter((shot) => shot.entities.Shot).map(drawnAt('Shot'))
  expect(flown.length).toBeGreaterThan(6)
  expect(flown.filter(({ x }) => x < FAR)).toEqual([])
})

const ROOM: SceneJson = { waicaScene: 3, camera: { position: [30, 5] }, entities: [{ name: 'Table', position: [28, 5] }] }

/** A Show of RUN whose Game also knows ROOM, a scene whose camera stands still. */
async function withRoom(): Promise<Show> {
  const show = await play(RUN, { Once })
  show.game.registerSceneCatalog({ scenes: { room: ROOM }, registry: { components: {} } })
  return show
}

it('draws a loaded scene from its own camera on a frame that runs no step', async () => {
  const show = await withRoom()
  const { game } = show
  show.frames(31)
  let steps = 0
  game.onUpdate(() => {
    steps += 1
  })
  once(game, () => game.loadSceneByName('room'))
  do show.frames(1)
  while (steps === 0)
  // The swap waits for the next frame, which at 144 Hz follows this step without one of its own.
  const [loaded] = show.frames(1)

  expect(steps).toBe(1)
  expect(defined(loaded).fraction).toBeLessThan(1)
  expect(defined(loaded).camera).toEqual({ x: 30, y: 5 })
  expect(defined(loaded).entities).toEqual({ Table: { x: 28, y: 5 } })
})

it('draws a scene loaded while paused from its own camera, for the whole pause', async () => {
  const show = await withRoom()
  show.frames(31)
  show.game.simulate = false
  show.game.loadSceneByName('room')
  expect(show.frames(3).map(cameraOf)).toEqual([{ x: 30, y: 5 }, { x: 30, y: 5 }, { x: 30, y: 5 }])
})

it.each([
  { how: 'setSceneCamera', cut: (game: Game) => game.setSceneCamera({ position: [FAR, 0] }) },
  {
    how: 'placeSceneCamera, for a camera the game moves itself',
    cut: (game: Game) => {
      game.camera.position.x = FAR
      game.placeSceneCamera()
    },
  },
])('cuts a camera that follows nothing with $how', async ({ cut }) => {
  const show = await play({ ...RUN, camera: { position: [0, 0] } }, { Once })
  const shots = shotsAround(show, once, () => cut(show.game))
  expect([...new Set(shots.map((shot) => shot.camera.x))]).toEqual([0, FAR])
})
