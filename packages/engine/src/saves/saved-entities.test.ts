// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from '../component.js'
import { Game } from '../game.js'
import { resetFakeRendering } from '../test-renderer.js'
import type { SaveValue } from './save-file.js'
import { captureEntities, restoreEntities } from './saved-entities.js'
import { defined } from '../test-support.js'

// Review of PR #310 (ADR 0037): of entities that share a name, capture and
// restore pick the same one, whatever state it holds at the moment.

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

class Lever extends Component {
  static override componentName = 'Lever'
  pulled = false
  override saveState(): SaveValue | undefined {
    return this.pulled ? { pulled: true } : undefined
  }
  override restoreState(): void {
    this.pulled = true
  }
}

/** Keeps nothing: it has no saveState. */
class Torch extends Component {
  static override componentName = 'Torch'
}

/** A Game holding one entity per entry, named `name`, with a Lever when `lever` says (pulled or not). */
function world(entries: Array<{ name: string; lever?: 'pulled' | 'down' }>): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas })
  for (const { name, lever } of entries) {
    const entity = game.spawn(name)
    if (!lever) entity.add(Torch)
    else entity.add(Lever).pulled = lever === 'pulled'
  }
  return game
}

const levers = (game: Game): boolean[] => game.entities.map((entity) => entity.get(Lever)?.pulled ?? false)

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetFakeRendering()
})

describe('entities that share a name', () => {
  it('restore into the one capture saved, past a homonym that keeps nothing', () => {
    const saved = captureEntities(world([{ name: 'Twin' }, { name: 'Twin', lever: 'pulled' }]).entities)
    expect(saved).toEqual([{ path: ['Twin'], components: { Lever: { pulled: true } } }])

    const loaded = world([{ name: 'Twin' }, { name: 'Twin', lever: 'down' }])
    restoreEntities(loaded.entities, saved)
    expect(levers(loaded)).toEqual([false, true])
  })

  it('count only the first that can keep state, so a later one’s state is reported, never put on the first', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const saved = captureEntities(world([{ name: 'Twin', lever: 'down' }, { name: 'Twin', lever: 'pulled' }]).entities)
    expect(saved).toEqual([])
    expect(warn).toHaveBeenCalledWith('[waica] saves: two entities named "Twin" keep state; only the first is saved')
  })

  it('still save the first of two that both hold state', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = world([{ name: 'Twin', lever: 'pulled' }, { name: 'Twin', lever: 'pulled' }])
    const saved = captureEntities(game.entities)
    expect(saved).toEqual([{ path: ['Twin'], components: { Lever: { pulled: true } } }])
    const loaded = world([{ name: 'Twin', lever: 'down' }, { name: 'Twin', lever: 'down' }])
    restoreEntities(loaded.entities, saved)
    expect(levers(loaded)).toEqual([true, false])
  })
})

// Issue #299, ADR 0050: a child is saved by its path, its ancestors' names first.
describe('entities that hang from others', () => {
  /** Two shelves, each holding a Lever named the same: only the path tells them apart. */
  function shelves(pulled: 'Left' | 'Right' | null): Game {
    const game = world([{ name: 'Left' }, { name: 'Right' }])
    for (const shelf of ['Left', 'Right']) {
      const lever = game.spawn('Lever')
      lever.add(Lever).pulled = shelf === pulled
      lever.attach(game.entities.find((entity) => entity.name === shelf) ?? null)
    }
    return game
  }

  it('save each by its path and restore it into the entity at that path', () => {
    const saved = captureEntities(shelves('Right').entities)
    expect(saved).toEqual([{ path: ['Right', 'Lever'], components: { Lever: { pulled: true } } }])

    const loaded = shelves(null)
    restoreEntities(loaded.entities, saved)
    expect(loaded.entities.filter((entity) => entity.name === 'Lever').map((entity) => [entity.parent?.name, entity.get(Lever)?.pulled])).toEqual([
      ['Left', false],
      ['Right', true],
    ])
  })

  it('name the path of two children that share it in the warning, unambiguously', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const game = shelves(null)
    const left = defined(game.entities.find((entity) => entity.name === 'Left'))
    for (const lever of game.entities.filter((entity) => entity.name === 'Lever')) {
      lever.attach(left)
      defined(lever.get(Lever)).pulled = true
    }
    captureEntities(game.entities)
    expect(warn).toHaveBeenCalledWith('[waica] saves: two entities at the path ["Left","Lever"] keep state; only the first is saved')
  })

  it('miss an entity whose path changed', () => {
    const saved = captureEntities(shelves('Right').entities)
    const loaded = world([{ name: 'Lever', lever: 'down' }])
    restoreEntities(loaded.entities, saved)
    expect(levers(loaded)).toEqual([false])
  })
})
