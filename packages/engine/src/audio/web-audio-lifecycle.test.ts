import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebAudioBackend } from './web-audio-backend.js'

class RejectingAudioContext {
  readonly destination = {}
  createGain(): { gain: { value: number }; connect(): void } {
    return { gain: { value: 1 }, connect: () => {} }
  }
  suspend(): Promise<void> {
    return Promise.reject(new Error('suspend refused'))
  }
  resume(): Promise<void> {
    return Promise.reject(new Error('resume refused'))
  }
  close(): Promise<void> {
    return Promise.reject(new Error('close refused'))
  }
}

interface GainEvent {
  type: 'set' | 'ramp'
  value: number
  time: number
}

/** Also plays sounds, and records the automation events scheduled on any gain. */
class PlayableAudioContext extends RejectingAudioContext {
  currentTime = 0
  readonly gainEvents: GainEvent[] = []
  override createGain() {
    const gain = {
      value: 1,
      setValueAtTime: (value: number, time: number) => {
        this.gainEvents.push({ type: 'set', value, time })
      },
      linearRampToValueAtTime: (value: number, time: number) => {
        this.gainEvents.push({ type: 'ramp', value, time })
      },
    }
    return { gain, connect: () => {} }
  }
  createBufferSource() {
    return { connect: () => {}, start: () => {}, stop: () => {} }
  }
  createStereoPanner() {
    return { pan: { value: 0 }, connect: () => {} }
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

describe('WebAudioBackend context lifecycle', () => {
  it('reports a rejected resume, suspend or close instead of leaving it unhandled', async () => {
    vi.stubGlobal('AudioContext', RejectingAudioContext)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const backend = new WebAudioBackend()

    backend.resume()
    backend.suspend()
    backend.close()
    await settle()

    expect(error.mock.calls.map((call) => String(call[0]))).toEqual([
      '[waica] audio resume failed: resume refused',
      '[waica] audio suspend failed: suspend refused',
      '[waica] audio close failed: close refused',
    ])
  })
})

describe('WebAudioBackend fade-out', () => {
  it('ramps from the current volume at the time of the stop, not from the last volume change', () => {
    const context = new PlayableAudioContext()
    vi.stubGlobal('AudioContext', function () {
      return context
    })
    const handle = new WebAudioBackend().play({}, { channel: 'music', volume: 1, loop: true, onEnded: () => {} })
    handle.setVolume(0.5)

    context.currentTime = 30
    handle.stop(1000)

    expect(context.gainEvents).toEqual([
      { type: 'set', value: 0.5, time: 30 },
      { type: 'ramp', value: 0, time: 31 },
    ])
  })
})
