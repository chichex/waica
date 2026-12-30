// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// @waica/engine resolves its own nested `three` copy, so the mock has to
// target that exact module, as particle-cues.test.ts does.
vi.mock(
  new URL('../../engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { Game, StateMachine } from '@waica/engine'
import { Health, isBlockedEvent } from './health'
import { DamageGuard } from './test-damage-guard'

// Issue #413: the components of an entity change or block a hit before its
// Health takes it.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

const games: Game[] = []

/** A Victim with 10 health in a real Game, an Attacker, and every event its Health emits. */
function arena(props: Partial<Health> = {}) {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas })
  games.push(game)
  const events: Array<{ name: string; payload: unknown }> = []
  for (const name of ['damage', 'blocked', 'death']) game.events.on(name, (payload) => events.push({ name, payload }))
  const entity = game.spawn('Victim')
  const health = entity.add(Health, { max: 10, ...props })
  return { game, entity, health, events, source: game.spawn('Attacker') }
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  for (const game of games.splice(0)) game.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('takes what the components leave of a hit, each given what the one before it left', () => {
  const { entity, health, events, source } = arena()
  const armor = entity.add(DamageGuard, { change: (amount) => amount - 2 })
  const cloak = entity.add(DamageGuard, { change: (amount) => amount })

  health.damage(5, source)

  expect(armor.asked).toEqual([{ amount: 5, source }])
  expect(cloak.asked).toEqual([{ amount: 3, source }])
  expect(health.current).toBe(7)
  expect(events).toEqual([{ name: 'damage', payload: { entity, amount: 3, current: 7, source } }])
})

it('is blocked by a shield behind the armor, naming who blocked, who struck and the whole amount', () => {
  const { entity, health, events, source } = arena()
  entity.add(DamageGuard, { change: (amount) => amount - 2 })
  const shield = entity.add(DamageGuard)

  health.damage(5, source)

  expect(shield.asked).toEqual([{ amount: 3, source }])
  expect(health.current).toBe(10)
  expect(events).toEqual([{ name: 'blocked', payload: { entity, amount: 5, source } }])
})

it('does nothing a hit does when it is blocked, and announces every try', () => {
  const { game, entity, health, events, source } = arena({ invulnerability: 1, hurtSound: 'hurt', damageNumber: 'number', healthBar: 'bar' })
  const signal = vi.spyOn(entity.add(StateMachine, { initial: 'idle', states: { idle: {} } }), 'signal')
  const play = vi.spyOn(game.audio, 'play')
  const attach = vi.spyOn(game.ui, 'attach')
  entity.add(DamageGuard)

  health.damage(5, source)
  health.damage(5, source)

  expect(events.map(({ name }) => name)).toEqual(['blocked', 'blocked'])
  expect([health.current, health.invulnerable, health.blinking]).toEqual([10, false, false])
  expect(health.lastDamageSource).toBeUndefined()
  for (const effect of [signal, play, attach]) expect(effect).not.toHaveBeenCalled()
})

it.each([0, -2, Number.NaN])('ends at the first component that leaves %s, so a later one cannot bring the hit back', (left) => {
  const { entity, health, events, source } = arena()
  entity.add(DamageGuard, { change: () => left })
  const later = entity.add(DamageGuard, { change: () => 4 })

  health.damage(5, source)

  expect(later.asked).toEqual([])
  expect(health.current).toBe(10)
  expect(events).toEqual([{ name: 'blocked', payload: { entity, amount: 5, source } }])
})

it('asks no component about infinite damage, which kills whatever they block', () => {
  const { entity, health, events, source } = arena()
  const shield = entity.add(DamageGuard)

  health.damage(Infinity, source)

  expect(shield.asked).toEqual([])
  expect(entity.alive).toBe(false)
  expect(events.map(({ name }) => name)).toEqual(['damage', 'death'])
})

it('asks no component about a hit the invulnerability window ignores', () => {
  const { entity, health, events } = arena({ invulnerability: 1 })
  const armor = entity.add(DamageGuard, { change: (amount) => amount })

  health.damage(1)
  health.damage(1)

  expect(armor.asked).toEqual([{ amount: 1, source: undefined }])
  expect(events.map(({ name }) => name)).toEqual(['damage'])
})

it('reads a blocked payload only when it carries who blocked and how much', () => {
  const { entity, source } = arena()
  expect(isBlockedEvent({ entity, amount: 5, source })).toBe(true)
  expect(isBlockedEvent({ entity, amount: 5, source: undefined })).toBe(true)
  const rejected: Array<[string, unknown]> = [
    ['undefined', undefined],
    ['null', null],
    ['a name', 'Victim'],
    ['no entity', { amount: 5, source }],
    ['an entity name', { entity: 'Victim', amount: 5, source }],
    ['no amount', { entity, source }],
    ['a source name', { entity, amount: 5, source: 'Attacker' }],
  ]
  for (const [label, payload] of rejected) expect(isBlockedEvent(payload), label).toBe(false)
})
