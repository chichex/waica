import { vi } from 'vitest'
import type { MemorySaveBackend } from '../saves/save-backend.js'
import { scene3d } from '../test-game-3d.js'
import { worldOf, type PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'
import type { PhysicsWorld } from './physics-world.js'
import { BALL_LINK, CHAIN, live } from './test-hinges.js'
import { boxFile, modelled, modelledFixture, ShapedModels } from './test-model-collider.js'

export const anchorFile = boxFile([0.6, 0.2, 0.6])
export const topFile = boxFile([0.18, 1.1, 0.18])
export const tipFile = boxFile([0.2, 1.1, 0.18])

export async function chainSaveFixture(backend: MemorySaveBackend, hold: boolean | 'tip') {
  const models = new ShapedModels()
  if (hold === 'tip') models.hold(tipFile)
  if (hold === true) {
    models.hold(anchorFile)
    models.hold(topFile)
  }
  const fixture = await modelledFixture([], { models, game: { interpolate: true, saves: { backend } } })
  const top = modelled('Top', topFile, { shape: 'hull', position: [0, 3.5, 0], extra: [
    { ...BALL_LINK, props: { ...BALL_LINK.props, hingeTarget: 'Anchor' } },
  ] })
  const anchor = modelled('Anchor', anchorFile, { shape: 'hull', position: [0, 4, 0] })
  const tip = hold === 'tip' ? modelled('Tip', tipFile, { shape: 'hull', position: [0, 1.5, 0], extra: [
    { ...BALL_LINK, props: { ...BALL_LINK.props, hingeTarget: 'Middle' } },
  ] }) : defined(CHAIN[0])
  fixture.game.registerSceneCatalog({ scenes: { chain: scene3d([tip, defined(CHAIN[1]), top, anchor]) }, registry: fixture.registry })
  return fixture
}

export function linkStates(fixture: PhysicsFixture): number[][] {
  const xyz = ({ x, y, z }: { x: number; y: number; z: number }) => [x, y, z]
  return CHAIN.map(({ name }) => {
    const { body } = live(fixture, name)
    const rotation = body.rotation()
    return [...xyz(body.translation()), ...xyz(rotation), rotation.w, ...xyz(body.linvel()), ...xyz(body.angvel())]
  })
}

export function beforeChainStep<T>(fixture: PhysicsFixture, read: () => T): () => NonNullable<T> {
  const world = worldOf(fixture.game)
  let seen: T | undefined
  const watch = ({ raw }: PhysicsWorld) => {
    const step = raw.step.bind(raw)
    vi.spyOn(raw, 'step').mockImplementation((...args) => {
      if (raw.timestep > 0) seen = read()
      step(...args)
    })
  }
  if (world.shuffled) {
    const reorder = world.inOrderOf.bind(world)
    vi.spyOn(world, 'inOrderOf').mockImplementation((entities) => {
      const ordered = reorder(entities)
      watch(ordered)
      return ordered
    })
  } else watch(world)
  return () => defined(seen)
}
