// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Component, installArchetype, RigidBody, type Game, type SceneEntityJson } from '@waica/engine'
import { use3dTestEnvironment } from '../../engine/src/test-game-3d.js'
import { worldOf } from '../../engine/src/test-physics-3d.js'
import { defined } from '../../engine/src/test-support.js'
import { Chaser } from './chaser.js'
import { box, Driver, frame, prey, recordSearches, scheduledArena, walker } from './test-route-3d.js'

use3dTestEnvironment()
beforeEach(() => installArchetype({ roles: { player: { description: 'The prey Chaser looks for.', states: {} } } }))
afterEach(() => vi.restoreAllMocks())

function chase(name: string, at: [number, number], range = 12): SceneEntityJson {
  return walker(name, at, { type: 'Chaser', props: { range } })
}

function group(count: number): SceneEntityJson[] {
  return Array.from({ length: count }, (_, i) => chase(`Chaser-${i}`, [0.25 + ((i % 5) - 4) * 0.9, -0.55 - (3 - Math.floor(i / 5))]))
}

async function wakeTwenty(stepsPerFrame: number) {
  const { game } = await scheduledArena([...group(20), prey([0.25, 4]), box('Wall', [0, 0], [6, 2, 0.2])])
  const log = recordSearches()
  const positions: number[][][] = []
  const movers = game.entities.filter(({ name }) => name.startsWith('Chaser-'))
  game.onUpdate(() => positions.push(movers.map(({ position }) => position.toArray())))
  game.simulate = true
  try {
    for (let steps = 0; steps < 24; steps += stepsPerFrame) frame(game, stepsPerFrame)
    return { searches: log.searches, positions }
  } finally {
    log.stop()
    game.dispose()
  }
}

it('gives twenty blocked Chasers a turn in step and entity order, independent of frame grouping', async () => {
  const run = await wakeTwenty(1)
  expect(await wakeTwenty(6)).toEqual(run)
  expect(run.searches.slice(0, 20).map(({ name, step }) => [name, step])).toEqual(group(20).map(({ name }, i) => [name, i + 1]))
  expect(new Set(run.searches.map(({ step }) => step)).size).toBe(run.searches.length)
  const x = (step: number, mover: number) => defined(defined(defined(run.positions[step - 1])[mover])[0])
  // The goal is straight across z. Check sideways movement, not just distance traveled.
  expect(Math.abs(x(20, 19) - x(19, 19))).toBeLessThan(0.01)
  expect(Math.abs(x(21, 19) - x(20, 19))).toBeGreaterThan(0.01)
  // Chaser-4's second search is due on step 20 but the first batch still owns it.
  expect(Math.abs(x(20, 4) - x(19, 4))).toBeGreaterThan(0.01)
})

it.each([[2, [1, 1, 2, 2]], [Infinity, [1, 2, 3, 4]], [1.5, [1, 2, 3, 4]], [5, [1, 2, 3, 4]]] as const)(
  'limits a large batch with a budget of %s', async (searches, steps) => {
    const fixture = await scheduledArena([...group(4), prey([0.25, 4])], { searches })
    const log = recordSearches()
    fixture.step(4)
    expect(log.searches.map(({ step }) => step)).toEqual(steps)
  },
)

it('plans on the request step for an older and a new follower after a batch', async () => {
  const fixture = await scheduledArena([...group(3), chase('New', [3, -3]), prey([0.25, 4])])
  const driver = (name: string) => defined(fixture.game.find(name)?.get(Driver))
  driver('New').active = false
  const log = recordSearches()
  fixture.step(1)
  expect(log.searches.map(({ name }) => name)).toEqual(['Chaser-0'])
  driver('Chaser-0').active = false
  driver('Chaser-1').active = false
  driver('New').active = true
  fixture.step(1)
  expect(log.searches.slice(1)).toMatchObject([{ name: 'Chaser-2', step: 2 }, { name: 'New', step: 2 }])
})

it('does not pay for a mover destroyed later in the same update, nor dispatch during paused frames', async () => {
  class DestroyFirst extends Component {
    override onUpdate(): void { this.game.find('Chaser-0')?.destroy() }
  }
  const { game } = await scheduledArena([...group(4), prey([0.25, 4])])
  game.spawn('Destroyer').add(DestroyFirst)
  const log = recordSearches()
  game.simulate = true
  frame(game, 1)
  game.simulate = false
  for (let i = 0; i < 8; i += 1) frame(game, 6)
  expect(log.searches).toMatchObject([{ name: 'Chaser-1', step: 1 }])
  game.simulate = true
  frame(game, 1)
  expect(log.searches[1]).toMatchObject({ name: 'Chaser-2', step: 2 })
})

it('plans for a lone Chaser the same step, but a later brake wins and the child is turned before physics', async () => {
  class Brake extends Component {
    static override updateAfter = ['Driver']
    override onUpdate(): void { defined(this.entity.get(RigidBody)).desiredVelocity = { x: 0, z: 0 } }
  }
  const fixture = await scheduledArena([chase('Ghoul', [0, 0]), prey([4, 0])])
  const ghoul = defined(fixture.game.find('Ghoul'))
  ghoul.add(Brake)
  const child = fixture.game.spawn('Pointer')
  child.position.set(0, 0.9, 1)
  child.attach(ghoul)
  const world = worldOf(fixture.game)
  const step = world.step.bind(world)
  const seen: number[] = []
  vi.spyOn(world, 'step').mockImplementation((entities) => { seen.push(child.position.x); step(entities) })
  const log = recordSearches()
  fixture.step(1)
  expect(log.searches).toMatchObject([{ name: 'Ghoul', step: 1 }])
  // The child is one unit ahead, turned by 540 degrees/s for one 1/60 s step.
  expect(seen[0]).toBeCloseTo(Math.sin(Math.PI / 20))
  expect(ghoul.node.rotation.y).toBeCloseTo(Math.PI / 20)
  expect(ghoul.position.x).toBe(0)
  expect(defined(ghoul.get(RigidBody)).desiredVelocity).toEqual({ x: 0, z: 0 })
})

it.each([[0, 1], [2, 3]])('lets a host-driven Chaser share a step budget with %s component followers', async (followers, searchStep) => {
  const fixture = await scheduledArena([
    ...group(followers), chase('Ghoul', [0.25, -1]), prey([0.25, 4]), box('Wall', [0, 0], [6, 2, 0.2]),
  ])
  const ghoul = defined(fixture.game.find('Ghoul'))
  defined(ghoul.get(Driver)).active = false
  fixture.game.onUpdate((dt) => defined(ghoul.get(Chaser)).step(dt))
  const log = recordSearches()
  fixture.step(searchStep)
  expect(log.searches.filter(({ name }) => name === 'Ghoul')).toMatchObject([{ step: searchStep }])
  expect(log.searches.map(({ step }) => step)).toEqual(Array.from({ length: searchStep }, (_, i) => i + 1))
  fixture.step(1)
  expect(Math.abs(defined(ghoul.get(RigidBody)).desiredVelocity.x)).toBeGreaterThan(0.5)
})

async function unreachable(retrySteps?: number) {
  return scheduledArena([chase('Ghoul', [0, 0], 6), box('Tower', [0, 4], [2, 3, 2]), prey([0, 4], 3.9)], { retrySteps })
}

function placeGoal(game: Game, x: number): void {
  defined(game.find('Player')).position.x = x
}

it.each([[8, 8], [Infinity, 60], [7.5, 60]])('retries after %s steps (effective %s), even after losing sight', async (option, expected) => {
  const fixture = await unreachable(option)
  const log = recordSearches()
  fixture.step(1)
  placeGoal(fixture.game, 30)
  fixture.step(2)
  placeGoal(fixture.game, 0)
  fixture.step(expected - 3)
  expect(log.searches.map(({ step }) => step)).toEqual([1])
  fixture.step(1)
  expect(log.searches.map(({ step }) => step)).toEqual([1, expected + 1])
})

it.each([false, true])('shares the search budget when a goal changes height (multiFloor: %s)', async (multiFloor) => {
  const deck = { ...box('Deck', [0.25, 4], [3, 0.2, 3]), position: [0.25, 2.3, 4] } satisfies SceneEntityJson
  const movers = group(3)
  const fixture = await scheduledArena([...movers, deck, prey([0.25, 4], 0)])
  for (const { name } of movers) defined(fixture.game.find(name)?.get(Chaser)).multiFloor = multiFloor
  const log = recordSearches()
  fixture.step(3)
  defined(fixture.game.find('Player')).position.y = 2.4
  fixture.step(3)

  expect(log.searches.map(({ step }) => step)).toEqual(multiFloor ? [1, 2, 3, 4, 5, 6] : [1, 2, 3])
})

it('retries early when the goal moves by more than one unit from the failed attempt', async () => {
  const fixture = await unreachable()
  const log = recordSearches()
  fixture.step(1)
  placeGoal(fixture.game, 1)
  fixture.step(1)
  placeGoal(fixture.game, 1.1)
  fixture.step(1)
  expect(log.searches.map(({ step }) => step)).toEqual([1, 3])
})

it.each(['remove', 'disable', 'carry', 'slide shape on its body'] as const)('retries early when physics can %s a fixed obstruction', async (change) => {
  const fixture = await unreachable()
  const { game } = fixture
  const obstacle = defined(game.find('Tower'))
  const parent = game.spawn('Carrier')
  if (change === 'carry') obstacle.attach(parent)
  const log = recordSearches()
  fixture.step(1)
  if (change === 'remove') obstacle.destroy()
  else if (change === 'disable') defined(worldOf(game).recordOf(obstacle)).shape.setEnabled(false)
  else if (change === 'slide shape on its body') defined(worldOf(game).recordOf(obstacle)).shape.setTranslationWrtParent({ x: 10, y: 0, z: 0 })
  else parent.position.x = 10
  fixture.step(1)
  expect(log.searches.map(({ step }) => step)).toEqual([1, 2])
  fixture.step(75)
  expect(defined(game.find('Ghoul')).position.z).toBeGreaterThan(3.3)
})

it('ignores a visual-only fixed transform and changes to bodies excluded from the grid', async () => {
  const fixture = await unreachable()
  const { game } = fixture
  const log = recordSearches()
  fixture.step(1)
  defined(game.find('Tower')).position.x = 10
  defined(game.find('Ghoul')).position.z += 0.15
  fixture.step(3)
  expect(log.searches.map(({ step }) => step)).toEqual([1])
})

it('keeps an exhausted partial Route halted while its retry waits', async () => {
  const fixture = await scheduledArena([
    ...group(3), chase('Ghoul', [0, 0]), box('Tower', [0, 4], [2, 3, 2]), prey([0, 4], 3.9),
  ], { retrySteps: 100 })
  const { game } = fixture
  const drivers = group(3).map(({ name }) => defined(game.find(name)?.get(Driver)))
  for (const driver of drivers) driver.active = false
  const log = recordSearches()
  fixture.step(100)
  const ghoul = defined(game.find('Ghoul'))
  expect(ghoul.position.z).toBeGreaterThan(1.5)
  expect(defined(ghoul.get(RigidBody)).desiredVelocity).toEqual({ x: 0, z: 0 })
  for (const driver of drivers) driver.active = true
  fixture.step(1)
  expect(log.searches.map(({ name }) => name)).toEqual(['Ghoul', 'Chaser-0'])
  expect(defined(ghoul.get(RigidBody)).desiredVelocity).toEqual({ x: 0, z: 0 })
  fixture.step(3)
  expect(log.searches.at(-1)).toMatchObject({ name: 'Ghoul', step: 104 })
})

it('remembers a failed Patrol endpoint when it comes back from the other end of a short rail', async () => {
  const fixture = await scheduledArena([
    walker('Rat', [0.25, 0.25], { type: 'Patrol', props: { distance: 0.75, speed: 4 } }),
    box('Block', [1.1, 0.25], [0.7, 2, 20]),
  ], { retrySteps: 120 })
  const log = recordSearches()
  fixture.step(16)
  expect(defined(fixture.game.find('Rat')).position.x).toBeLessThan(-0.35)
  fixture.step(60)
  expect(log.searches.filter(({ goal }) => goal > 0)).toEqual([{ name: 'Rat', step: 1, goal: 1 }])
})

it('tries straight while a Patrol waits at a column, then takes its original detour without turning back', async () => {
  const fixture = await scheduledArena([
    ...group(3), prey([0, -5]),
    walker('Rat', [0.25, 0.25], { type: 'Patrol', props: { speed: 15 } }),
    box('Column', [1.15, 0.25], [0.6, 2, 1]),
  ])
  const rat = defined(fixture.game.find('Rat'))
  const log = recordSearches()
  fixture.step(1)
  expect(rat.position.x).toBeGreaterThan(0.25)
  fixture.step(3)
  expect(log.searches.find(({ name }) => name === 'Rat')).toEqual({ name: 'Rat', step: 4, goal: 3.25 })
  fixture.step(1)
  expect(Math.abs(defined(rat.get(RigidBody)).desiredVelocity.z)).toBeGreaterThan(3)
})

it('turns at the real end of a short open rail before its first search is served', async () => {
  const fixture = await scheduledArena([
    ...group(4), prey([0, -5]), walker('Rat', [6, 0.25], { type: 'Patrol', props: { distance: 0.5, speed: 15 } }),
  ])
  const log = recordSearches()
  fixture.step(2)
  const rat = defined(fixture.game.find('Rat'))
  const end = rat.position.x
  expect(end).toBeCloseTo(6.5, 1)
  fixture.step(1)
  expect(rat.position.x).toBeLessThan(end - 0.15)
  expect(log.searches.some(({ name }) => name === 'Rat')).toBe(false)
})

function pen(name: string, x: number): SceneEntityJson[] {
  return [
    walker(name, [x, 0.25], { type: 'Patrol' }),
    box(`${name} East`, [x + 0.55, 0.25], [0.2, 2, 2]),
    box(`${name} West`, [x - 0.55, 0.25], [0.2, 2, 2]),
    box(`${name} North`, [x, -0.3], [2, 2, 0.2]),
    box(`${name} South`, [x, 0.8], [2, 2, 0.2]),
  ]
}

it('plans both ends on the request step for two Patrols and does not retry until an opening', async () => {
  const fixture = await scheduledArena([...pen('A', 0.25), ...pen('B', 5.25)])
  const log = recordSearches()
  fixture.step(20)
  expect(log.searches).toEqual([
    { name: 'A', step: 1, goal: 3.25 }, { name: 'A', step: 1, goal: -2.75 },
    { name: 'B', step: 1, goal: 8.25 }, { name: 'B', step: 1, goal: 2.25 },
  ])
  defined(fixture.game.find('B East')).destroy()
  fixture.step(2)
  expect(log.searches[4]).toMatchObject({ step: 21 })
  const body = defined(fixture.game.find('B')?.get(RigidBody))
  expect(body.desiredVelocity.x).toBeGreaterThan(0)
})

it('spreads Patrol endpoints in a batch and admits early retries under the same budget', async () => {
  const fixture = await scheduledArena([...pen('A', 0.25), ...pen('B', 5.25), ...pen('C', 10.25)])
  const log = recordSearches()
  fixture.step(2)
  expect(log.searches).toEqual([{ name: 'A', step: 1, goal: 3.25 }, { name: 'A', step: 2, goal: -2.75 }])
  fixture.step(10)
  expect(log.searches).toHaveLength(6)
  defined(fixture.game.find('A East')).destroy()
  fixture.step(3)
  expect(log.searches.slice(6).map(({ step }) => step)).toEqual([13, 14, 15])
})

it('plans at once for a Chaser that a game timer steps, outside the updates of a Simulation Step', async () => {
  const { game, step } = await scheduledArena([chase('Timed', [0.25, -2]), prey([0.25, 4]), box('Wall', [0, 0], [6, 2, 0.2])])
  const mover = defined(game.find('Timed'))
  defined(mover.get(Driver)).active = false
  game.time.every(1 / 60, () => defined(mover.get(Chaser)).step(1 / 60))
  const log = recordSearches()
  step(90)
  expect(log.searches.length).toBeGreaterThan(0)
  expect(defined(log.searches[0]).name).toBe('Timed')
  // It went around the wall, not into it: it left the wall's line sideways.
  expect(Math.abs(mover.position.x - 0.25)).toBeGreaterThan(1)
})
