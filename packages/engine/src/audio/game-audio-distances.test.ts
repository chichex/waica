// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Game, type Entity } from '../index.js'
import type { AudioPlayOptions, SoundDistances, SoundHandle } from './types.js'
import { FakeAudioBackend, flush } from './test-helpers.js'

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

interface Stage {
  game: Game
  backend: FakeAudioBackend
  play: (uri: string, opts: AudioPlayOptions) => Promise<SoundHandle>
  frame: () => void
  /** The last volume sent to the nth sound that reached the backend. */
  volume: (nth: number) => number | undefined
  pan: (nth: number) => number | undefined
}

/** A 2D game, unlocked, with its camera at the origin. */
function stage(): Stage {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const backend = new FakeAudioBackend()
  const game = new Game({ canvas, audio: backend })
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }))
  return {
    game,
    backend,
    play: async (uri, opts) => {
      const handle = game.audio.play(uri, opts)
      await flush()
      return handle
    },
    frame: () => (game as unknown as { runFrame(steps: number): void }).runFrame(1),
    volume: (nth) => backend.playbacks[nth]?.setVolumeCalls.at(-1),
    pan: (nth) => backend.playbacks[nth]?.setPanCalls.at(-1),
  }
}

function spawnAt(game: Game, x: number): Entity {
  const entity = game.spawn('Player')
  entity.position.x = x
  return entity
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the distances of a positional sound', () => {
  it('start at 3 and 16, and the ones the game chooses hold for every sound', async () => {
    const { game, play, frame, volume } = stage()
    expect(game.audio.distances).toEqual({ referenceDistance: 3, maxDistance: 16 })
    await play('a.ogg', { at: { x: 30, y: 0 } })
    frame()
    expect(volume(0)).toBe(0)

    game.audio.distances = { referenceDistance: 20, maxDistance: 60 }
    await play('b.ogg', { at: { x: 40, y: 0 } })
    frame()

    expect(volume(0)).toBeCloseTo(0.75, 5)
    expect(volume(1)).toBeCloseTo(0.5, 5)
    game.dispose()
  })

  it('of one sound win over the game, and what it leaves out comes from the game', async () => {
    const { game, play, frame, volume } = stage()
    await play('both.ogg', { at: { x: 15, y: 0 }, referenceDistance: 10, maxDistance: 20 })
    await play('near.ogg', { at: { x: 13, y: 0 }, referenceDistance: 10 })
    await play('far.ogg', { at: { x: 21.5, y: 0 }, maxDistance: 40 })
    frame()

    expect(volume(0)).toBeCloseTo(0.5, 5)
    expect(volume(1)).toBeCloseTo(0.5, 5)
    expect(volume(2)).toBeCloseTo(0.5, 5)
    game.dispose()
  })

  it('of the game outlive the scene, copied from what was assigned', () => {
    const { game } = stage()
    const chosen = { referenceDistance: 20, maxDistance: 60 }
    game.audio.distances = chosen
    chosen.maxDistance = 1

    game.unloadScene()

    expect(game.audio.distances).toEqual({ referenceDistance: 20, maxDistance: 60 })
    game.dispose()
  })
})

describe('hearing from an entity', () => {
  it('measures the distance from it as it moves, and pans from the camera still', async () => {
    const { game, play, frame, volume, pan } = stage()
    const player = spawnAt(game, 6)
    game.audio.listener = player
    await play('step.ogg', { at: { x: 4, y: 0 } })
    frame()
    expect(volume(0)).toBe(1)
    // To the left of the player, to the right of the camera: the screen decides.
    expect(pan(0)).toBeCloseTo(4 / 6, 5)

    player.position.x = 12
    player.position.z = 50
    frame()

    expect(volume(0)).toBeCloseTo(8 / 13, 5)
    expect(pan(0)).toBeCloseTo(4 / 6, 5)
    game.dispose()
  })

  it('goes back to the camera when the game assigns null while a sound plays', async () => {
    const { game, play, frame, volume } = stage()
    game.audio.listener = spawnAt(game, 30)
    await play('step.ogg', { at: { x: 30, y: 0 } })
    frame()
    expect(volume(0)).toBe(1)

    game.audio.listener = null
    frame()

    expect(volume(0)).toBe(0)
    game.dispose()
  })

  it('measures in logical coordinates under an isometric projection', async () => {
    const { game, play, frame, volume } = stage()
    game.setSceneRender({ projection: 'isometric' })
    game.audio.listener = spawnAt(game, 10)
    await play('axis.ogg', { at: { x: 18, y: 0 } })
    await play('diagonal.ogg', { at: { x: 10 + 8 / Math.SQRT2, y: 8 / Math.SQRT2 } })
    frame()

    expect(volume(0)).toBeCloseTo(8 / 13, 5)
    expect(volume(1)).toBeCloseTo(8 / 13, 5)
    game.dispose()
  })
})

describe('a listening entity that is gone', () => {
  it('is heard from the camera again once destroyed', async () => {
    const { game, play, frame, volume } = stage()
    const player = spawnAt(game, 30)
    game.audio.listener = player
    await play('step.ogg', { at: { x: 30, y: 0 } })
    frame()
    expect(volume(0)).toBe(1)

    player.destroy()
    frame()

    expect(volume(0)).toBe(0)
    expect(game.audio.listener).toBeNull()
    game.dispose()
  })

  it('reads null with no sound playing, so the next player can take its place', () => {
    const { game } = stage()
    const first = spawnAt(game, 0)
    game.audio.listener = first
    first.destroy()

    const next = spawnAt(game, 0)
    if (!game.audio.listener) game.audio.listener = next

    expect(game.audio.listener).toBe(next)
    game.dispose()
  })

  it('dies with its scene while a session sound plays on, heard from the camera', async () => {
    const { game, play, frame, volume } = stage()
    game.audio.listener = spawnAt(game, 30)
    await play('bed.ogg', { at: { x: 30, y: 0 }, scope: 'session' })
    frame()
    expect(volume(0)).toBe(1)

    game.unloadScene()
    frame()

    expect(volume(0)).toBe(0)
    expect(game.audio.listener).toBeNull()
    game.dispose()
  })
})

describe('distances that make no sense', () => {
  it('of the game warn once and leave the last valid pair', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game } = stage()
    game.audio.distances = { referenceDistance: 20, maxDistance: 60 }

    game.audio.distances = { referenceDistance: 60, maxDistance: 20 }
    game.audio.distances = { referenceDistance: -1, maxDistance: 20 }

    expect(game.audio.distances).toEqual({ referenceDistance: 20, maxDistance: 60 })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toContain('[waica] audio: game.audio.distances not used')
    game.dispose()
  })

  it('of a sound warn once for its uri, however often it plays, and use the game pair', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, play, frame, volume } = stage()
    await play('shout.ogg', { at: { x: 8, y: 0 }, maxDistance: Number.NaN })
    await play('shout.ogg', { at: { x: 8, y: 0 }, maxDistance: Number.NaN })
    frame()
    frame()

    expect(volume(0)).toBeCloseTo(8 / 13, 5)
    expect(volume(1)).toBeCloseTo(8 / 13, 5)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toContain('"shout.ogg"')
    game.dispose()
  })

  it('include a far one of a sound below the near one of the game', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game, play, frame, volume } = stage()
    await play('whisper.ogg', { at: { x: 8, y: 0 }, maxDistance: 2 })
    frame()
    frame()

    expect(volume(0)).toBeCloseTo(8 / 13, 5)
    expect(warn).toHaveBeenCalledTimes(1)
    game.dispose()
  })
})

describe('game distances that are not an object', () => {
  it.each([null, undefined, 40])('%s warns once and leaves the last valid pair', (value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game } = stage()
    game.audio.distances = { referenceDistance: 20, maxDistance: 60 }

    game.audio.distances = value as unknown as SoundDistances
    game.audio.distances = value as unknown as SoundDistances

    expect(game.audio.distances).toEqual({ referenceDistance: 20, maxDistance: 60 })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toContain('[waica] audio: game.audio.distances takes')
    game.dispose()
  })
})

describe('a listener that makes no sense', () => {
  it('warns once and keeps the one there was', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { game } = stage()
    const player = spawnAt(game, 0)
    game.audio.listener = player

    game.audio.listener = { x: 0, y: 0 } as unknown as Entity
    game.audio.listener = undefined as unknown as Entity

    expect(game.audio.listener).toBe(player)
    expect(warn).toHaveBeenCalledTimes(1)
    game.dispose()
  })
})
