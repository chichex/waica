// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioSubsystem } from './audio-subsystem.js'
import { FakeAudioBackend, flush } from './test-helpers.js'
import { defined } from '../test-support'

function makeSubsystem(
  resolveAsset?: (uri: string) => string,
): { audio: AudioSubsystem; backend: FakeAudioBackend; canvas: HTMLCanvasElement } {
  const canvas = document.createElement('canvas')
  document.body.append(canvas)
  const backend = new FakeAudioBackend()
  const audio = new AudioSubsystem({ canvas, backend, resolveAsset })
  return { audio, backend, canvas }
}

function unlock(): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }))
}

beforeEach(() => {
  document.body.innerHTML = ''
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CA-1 — playback, channels and master', () => {
  it('creates music and sfx at volume 1 from construction, in that order', () => {
    const { audio } = makeSubsystem()
    expect(audio.channels()).toEqual(['music', 'sfx'])
    expect(audio.channelState('music')).toEqual({ volume: 1, muted: false })
    expect(audio.channelState('sfx')).toEqual({ volume: 1, muted: false })
  })

  it('hands the backend the resolved uri, channel, volume and loop flag', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()

    audio.play('swing.ogg', { channel: 'ambient', volume: 0.4, loop: true })
    await flush()

    expect(backend.loadCalls).toEqual([{ uri: 'swing.ogg' }])
    expect(backend.playCalls).toEqual([{ resource: 'swing.ogg', channel: 'ambient', volume: 0.4, loop: true }])
  })

  it('defaults channel to sfx, volume to 1 and loop to false', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()

    audio.play('hit.ogg')
    await flush()

    expect(backend.playCalls).toEqual([{ resource: 'hit.ogg', channel: 'sfx', volume: 1, loop: false }])
  })

  it('creates a channel named by play() at volume 1 and enumerates it', async () => {
    const { audio } = makeSubsystem()
    unlock()

    audio.play('bed.ogg', { channel: 'ambient' })
    await flush()

    expect(audio.channels()).toEqual(['music', 'sfx', 'ambient'])
    expect(audio.channelState('ambient')).toEqual({ volume: 1, muted: false })
  })

  it('setting the master forwards to the backend and is readable back', () => {
    const { audio, backend } = makeSubsystem()

    audio.master = 0.5

    expect(audio.master).toBe(0.5)
    expect(backend.masterVolumeCalls).toEqual([0.5])
  })

  it('setChannelVolume/setChannelMuted update channelState and forward to the backend', () => {
    const { audio, backend } = makeSubsystem()

    audio.setChannelVolume('music', 0.2)
    audio.setChannelMuted('music', true)

    expect(audio.channelState('music')).toEqual({ volume: 0.2, muted: true })
    expect(backend.channelVolumeCalls).toEqual([{ channel: 'music', volume: 0.2 }])
    expect(backend.channelMutedCalls).toEqual([{ channel: 'music', muted: true }])
  })

  it('reading channelState() of an unnamed channel reports defaults without creating it', () => {
    const { audio } = makeSubsystem()

    expect(audio.channelState('never-named')).toEqual({ volume: 1, muted: false })
    expect(audio.channels()).toEqual(['music', 'sfx'])
  })

  it('muting a channel makes its sounds inaudible without stopping them', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    const handle = audio.play('coin.ogg', { channel: 'sfx' })
    await flush()

    audio.setChannelMuted('sfx', true)

    expect(backend.channelMutedCalls).toEqual([{ channel: 'sfx', muted: true }])
    expect(handle.playing).toBe(true)
    expect(backend.playbacks[0]?.stops).toEqual([])
  })
})

describe('CA-1 — uri resolution', () => {
  it('resolves play()\'s uri through the injected resolver before it reaches the backend', async () => {
    const resolveAsset = (uri: string) => (uri === 'waica:theme' ? '/real/theme.ogg' : uri)
    const { audio, backend } = makeSubsystem(resolveAsset)
    unlock()

    audio.play('waica:theme', { channel: 'music' })
    await flush()

    expect(backend.loadCalls).toEqual([{ uri: '/real/theme.ogg' }])
    expect(backend.playCalls).toEqual([{ resource: '/real/theme.ogg', channel: 'music', volume: 1, loop: false }])
  })

  it('is idempotent: resolving an already-resolved uri (a pre-resolving caller) returns it unchanged', async () => {
    const resolveAsset = (uri: string) => (uri === 'waica:theme' ? '/real/theme.ogg' : uri)
    const { audio, backend } = makeSubsystem(resolveAsset)
    unlock()

    audio.play('/real/theme.ogg') // already resolved by the caller, same as a pre-fix workaround would pass
    await flush()

    expect(backend.playCalls).toEqual([{ resource: '/real/theme.ogg', channel: 'sfx', volume: 1, loop: false }])
  })

  it('passes the uri through unchanged with no resolver configured', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()

    audio.play('waica:theme')
    await flush()

    expect(backend.playCalls).toEqual([{ resource: 'waica:theme', channel: 'sfx', volume: 1, loop: false }])
  })

  it('preload() resolves every uri too', async () => {
    const resolveAsset = (uri: string) => (uri === 'waica:theme' ? '/real/theme.ogg' : uri)
    const { audio, backend } = makeSubsystem(resolveAsset)

    await audio.preload(['waica:theme', 'plain.ogg'])

    expect(backend.loadCalls.map((c) => c.uri).sort()).toEqual(['/real/theme.ogg', 'plain.ogg'])
  })

  it('liveSounds() reports the resolved uri, not the raw one passed to play()', async () => {
    const resolveAsset = (uri: string) => (uri === 'waica:theme' ? '/real/theme.ogg' : uri)
    const { audio } = makeSubsystem(resolveAsset)
    unlock()

    audio.play('waica:theme', { channel: 'music' })
    await flush()

    expect(audio.liveSounds()).toEqual([{ uri: '/real/theme.ogg', channel: 'music', scope: 'scene' }])
  })
})

describe('CA-2 — the handle', () => {
  it('reports playing true immediately after play()', async () => {
    const { audio } = makeSubsystem()
    unlock()

    const handle = audio.play('hit.ogg')

    expect(handle.playing).toBe(true)
    await flush()
    expect(handle.playing).toBe(true)
  })

  it('stop() with no fadeMs flips playing to false immediately and stops the backend handle', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    const handle = audio.play('hit.ogg')
    await flush()

    handle.stop()

    expect(handle.playing).toBe(false)
    expect(backend.playbacks[0]?.stops).toEqual([{ fadeMs: undefined }])
  })

  it('stop({ fadeMs }) keeps playing true for the length of the ramp, then flips false when the backend ends it', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    const handle = audio.play('hit.ogg')
    await flush()

    handle.stop({ fadeMs: 500 })

    expect(backend.playbacks[0]?.stops).toEqual([{ fadeMs: 500 }])
    expect(handle.playing).toBe(true)
    expect(audio.liveSounds()).toEqual([{ uri: 'hit.ogg', channel: 'sfx', scope: 'scene' }])

    backend.playbacks[0]?.finish()

    expect(handle.playing).toBe(false)
    expect(audio.liveSounds()).toEqual([])
  })

  it('setting volume after the backend attaches changes its gain', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    const handle = audio.play('hit.ogg', { volume: 1 })
    await flush()

    handle.volume = 0.3

    expect(handle.volume).toBe(0.3)
    expect(backend.playbacks[0]?.setVolumeCalls).toEqual([0.3])
  })

  it('setting volume before the backend attaches is honored at attach time', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    const handle = audio.play('hit.ogg', { volume: 1 })

    handle.volume = 0.2
    await flush()

    expect(backend.playCalls).toEqual([{ resource: 'hit.ogg', channel: 'sfx', volume: 0.2, loop: false }])
  })

  it('setting volume during an active fade does not restart it: the stored value updates but the backend write is skipped', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    const handle = audio.play('hit.ogg', { volume: 1 })
    await flush()

    handle.stop({ fadeMs: 500 })
    const setVolumeCallsWhenFadeStarted = backend.playbacks[0]?.setVolumeCalls.length

    handle.volume = 0.5

    // The stored value must still be readable back correctly...
    expect(handle.volume).toBe(0.5)
    // ...but writing it to the backend gain here would insert a
    // setValueAtTime before the ramp's end, per the Web Audio spec — which
    // jumps the gain back up to 0.5 and only then resumes descending to
    // zero, cutting the fade short. No new backend write must happen.
    expect(backend.playbacks[0]?.setVolumeCalls).toHaveLength(defined(setVolumeCallsWhenFadeStarted))
    expect(backend.playbacks[0]?.stops).toEqual([{ fadeMs: 500 }])
    expect(handle.playing).toBe(true)

    // The ramp finishing (the sound does not "outlive" the fade) still
    // ends it normally; the stored value was never lost in the meantime.
    backend.playbacks[0]?.finish()
    expect(handle.playing).toBe(false)
    expect(handle.volume).toBe(0.5)
  })
})

describe('CA-6 — autoplay unlock', () => {
  it('discards play() before any input: registers nothing, starts no AudioContext', async () => {
    const { audio, backend } = makeSubsystem()

    const handle = audio.play('hit.ogg')
    await flush()

    expect(handle.playing).toBe(false)
    expect(backend.loadCalls).toEqual([])
    expect(backend.playCalls).toEqual([])
    expect(backend.resumeCalls).toBe(0)
    expect(audio.liveSounds()).toEqual([])
  })

  it('unlocks on the first keydown: creates/resumes the backend once, then plays normally', async () => {
    const { audio, backend } = makeSubsystem()

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }))
    expect(backend.resumeCalls).toBe(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter' }))
    expect(backend.resumeCalls).toBe(1)

    audio.play('hit.ogg')
    await flush()
    expect(backend.playCalls).toHaveLength(1)
  })

  it('unlocks on the first pointerdown on the canvas', async () => {
    const { audio, backend, canvas } = makeSubsystem()

    canvas.dispatchEvent(new PointerEvent('pointerdown'))
    expect(backend.resumeCalls).toBe(1)

    canvas.dispatchEvent(new PointerEvent('pointerdown'))
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }))
    expect(backend.resumeCalls).toBe(1)

    audio.play('hit.ogg')
    await flush()
    expect(backend.playCalls).toHaveLength(1)
  })

  it('unlocks on a press over the canvas too: a touch control or a button of the UI overlay (ADR 0045)', () => {
    const { backend, canvas } = makeSubsystem()
    const overlay = document.createElement('div')
    defined(canvas.parentElement).append(overlay)

    overlay.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }))
    expect(backend.resumeCalls).toBe(1)
  })

  it('unlocks on a press over a canvas that joined the page after the Game was made, and never elsewhere', () => {
    const canvas = document.createElement('canvas')
    const backend = new FakeAudioBackend()
    // Outside the DOM, as GameUi allows: its overlay mounts lazily, beside wherever the canvas ends up.
    const audio = new AudioSubsystem({ canvas, backend })
    const container = document.createElement('div')
    const overlay = document.createElement('div')
    const elsewhere = document.createElement('div')
    container.append(canvas, overlay)
    document.body.append(container, elsewhere)

    elsewhere.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }))
    expect(backend.resumeCalls).toBe(0)
    overlay.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', bubbles: true }))
    expect(backend.resumeCalls).toBe(1)
    audio.dispose()
  })

  it('waits for a touch or a pen to lift, as the browser lets audio start only then (ADR 0045)', () => {
    for (const pointerType of ['touch', 'pen']) {
      document.body.innerHTML = ''
      const { backend, canvas } = makeSubsystem()

      canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerType, bubbles: true }))
      expect(backend.resumeCalls, pointerType).toBe(0)
      canvas.dispatchEvent(new PointerEvent('pointerup', { pointerType, bubbles: true }))
      expect(backend.resumeCalls, pointerType).toBe(1)
    }
  })

  it('never unlocks on a mouse button let go: its press already did', () => {
    const { backend, canvas } = makeSubsystem()

    canvas.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'mouse', bubbles: true }))
    expect(backend.resumeCalls).toBe(0)
  })

  describe('retained looping sounds (a music bed requested before unlock)', () => {
    it(
      'retains a loop requested with zero prior gestures: nothing reaches the backend until unlock, ' +
        'then it plays exactly once, on the same handle the caller has held since boot',
      async () => {
        const { audio, backend } = makeSubsystem()

        const handle = audio.play('bed.ogg', { channel: 'music', loop: true })
        await flush()

        // Nothing reached the backend yet, but the handle is already real.
        expect(backend.loadCalls).toEqual([])
        expect(backend.playCalls).toEqual([])
        expect(backend.resumeCalls).toBe(0)
        expect(handle.playing).toBe(true)

        unlock()
        await flush()

        expect(backend.playCalls).toEqual([{ resource: 'bed.ogg', channel: 'music', volume: 1, loop: true }])
        expect(handle.playing).toBe(true)
      },
    )

    it('a retained pre-unlock loop already appears in liveSounds(), before it ever reaches the backend', () => {
      const { audio } = makeSubsystem()

      audio.play('bed.ogg', { channel: 'music', loop: true, scope: 'session' })

      expect(audio.liveSounds()).toEqual([{ uri: 'bed.ogg', channel: 'music', scope: 'session' }])
    })

    it('stop() on a retained pre-unlock loop cancels the pending start: it never reaches the backend', async () => {
      const { audio, backend } = makeSubsystem()

      const handle = audio.play('bed.ogg', { channel: 'music', loop: true })
      handle.stop()
      expect(handle.playing).toBe(false)

      unlock()
      await flush()

      expect(backend.loadCalls).toEqual([])
      expect(backend.playCalls).toEqual([])
    })

    it('volume set on a retained pre-unlock loop is honored once it starts', async () => {
      const { audio, backend } = makeSubsystem()

      const handle = audio.play('bed.ogg', { channel: 'music', loop: true, volume: 1 })
      handle.volume = 0.3
      expect(handle.volume).toBe(0.3)

      unlock()
      await flush()

      expect(backend.playCalls).toEqual([{ resource: 'bed.ogg', channel: 'music', volume: 0.3, loop: true }])
    })

    it('positional placement (`at`) set before unlock survives the wait and is honored once it starts', async () => {
      const { audio, backend } = makeSubsystem()

      const handle = audio.play('bed.ogg', { channel: 'music', loop: true, at: { x: 1, y: 0 } })
      audio.updatePlacements({ x: 0, y: 0 }, (x, y) => ({ x, y }))

      unlock()
      await flush()

      expect(backend.playbacks[0]?.setPanCalls.at(-1)).toBeGreaterThan(0)
      expect(handle.playing).toBe(true)
    })

    it('{ scope: "session" } set before unlock survives: unloadScene() after unlock still leaves it playing', async () => {
      const { audio } = makeSubsystem()

      const music = audio.play('bed.ogg', { channel: 'music', loop: true, scope: 'session' })

      unlock()
      await flush()
      audio.unloadScene()

      expect(music.playing).toBe(true)
      expect(audio.liveSounds()).toEqual([{ uri: 'bed.ogg', channel: 'music', scope: 'session' }])
    })

    it(
      'registering silence (a Runtime Bridge, CA-5) also releases a retained pre-unlock loop, ' +
        'without ever resuming or suspending output',
      async () => {
        const { audio, backend } = makeSubsystem()

        const handle = audio.play('bed.ogg', { channel: 'music', loop: true })

        audio.setSilenced(true)
        await flush()

        expect(backend.playCalls).toEqual([{ resource: 'bed.ogg', channel: 'music', volume: 1, loop: true }])
        expect(backend.resumeCalls).toBe(0)
        expect(backend.suspendCalls).toBe(0)
        expect(handle.playing).toBe(true)
      },
    )
  })
})

describe('CA-9 — loading, caching and failure', () => {
  it('fetches and decodes a uri once; a second play() of it reuses the buffer, no second fetch', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()

    audio.play('hit.ogg')
    await flush()
    audio.play('hit.ogg')
    await flush()

    expect(backend.loadCalls).toEqual([{ uri: 'hit.ogg' }])
    expect(backend.playCalls).toHaveLength(2)
  })

  it('preload() resolves even when one file fails', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    backend.failUri('missing.ogg')

    await expect(audio.preload(['hit.ogg', 'missing.ogg'])).resolves.toBeUndefined()

    expect(backend.loadCalls.map((c) => c.uri).sort()).toEqual(['hit.ogg', 'missing.ogg'])
  })

  it('a uri that fails to load warns once and never throws; later play() calls stay silent', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    backend.failUri('missing.ogg')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(() => audio.play('missing.ogg')).not.toThrow()
    await flush()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(backend.playCalls).toEqual([])
    expect(audio.liveSounds()).toEqual([])

    expect(() => audio.play('missing.ogg')).not.toThrow()
    await flush()
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('stop({ fadeMs }) while output is suspended', () => {
  // A real WebAudio ramp and the source's stop() are scheduled against
  // context.currentTime, which does not advance while the context is
  // suspended (setActive(false) or a whole MCP Run Session under
  // setSilenced(true)). Neither would ever come due, so onEnded would never
  // fire and the sound would stay `playing: true`/in liveSounds() forever.
  // The fix treats a fade as an immediate stop while output is suspended —
  // this is exercised at the AudioSubsystem level (backend-agnostic), since
  // stopSound() already finishes an unfaded stop synchronously without
  // waiting for the backend's onEnded (see the `else` branch below it).

  it('under the editor pause (setActive(false)) completes immediately instead of leaking playing:true', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    const handle = audio.play('hit.ogg')
    await flush()

    audio.setActive(false)
    handle.stop({ fadeMs: 500 })

    expect(backend.playbacks[0]?.stops).toEqual([{ fadeMs: undefined }])
    expect(handle.playing).toBe(false)
    expect(audio.liveSounds()).toEqual([])
  })

  it('under a silenced Runtime Bridge session (setSilenced(true)) completes immediately too', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    const handle = audio.play('hit.ogg')
    await flush()

    audio.setSilenced(true)
    handle.stop({ fadeMs: 500 })

    expect(backend.playbacks[0]?.stops).toEqual([{ fadeMs: undefined }])
    expect(handle.playing).toBe(false)
    expect(audio.liveSounds()).toEqual([])
  })

  it('still fades normally once output is live again', async () => {
    const { audio, backend } = makeSubsystem()
    unlock()
    const handle = audio.play('hit.ogg')
    await flush()
    audio.setActive(false)
    audio.setActive(true)

    handle.stop({ fadeMs: 500 })

    expect(backend.playbacks[0]?.stops).toEqual([{ fadeMs: 500 }])
    expect(handle.playing).toBe(true)
    backend.playbacks[0]?.finish()
    expect(handle.playing).toBe(false)
  })
})
