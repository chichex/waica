import type { SoundHandle } from './types.js'

/**
 * Returned by play() for a non-looping call made before the first unlock:
 * registers nothing in `live`, touches no backend, and reports `playing`
 * false forever. A uri already known to have failed takes a different path
 * — it still registers a real sound (attach() -> drop()), so play() returns
 * a handleFor() handle whose `sound.ended` is already true instead of this one.
 */
export function inertHandle(initialVolume: number): SoundHandle {
  let volume = initialVolume
  return {
    get playing(): boolean {
      return false
    },
    get volume(): number {
      return volume
    },
    set volume(value: number) {
      volume = value
    },
    stop(): void {},
  }
}
