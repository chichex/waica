import type { DrawTotals } from './draw-counter.ts'
import { LOOP_END_MARK, LOOP_START_MARK } from './timings.ts'

interface FrameWindow {
  warmupFrames: number
  steps: number
  /** Render only; never advance Game Time or the deterministic input sequence. */
  render(): void
  step(): DrawTotals
  sync(): Promise<void>
  observe(): void
}

/** The time of each measured frame, and what the last one drew. */
export interface MeasuredFrames extends DrawTotals {
  frameMs: number[]
}

/** Warm shaders/targets outside the timing marks, then measure GPU-finished steps. */
export async function measureWindow(window: FrameWindow): Promise<MeasuredFrames> {
  for (let index = 0; index < window.warmupFrames; index++) {
    window.render()
    await window.sync()
  }
  const frameMs: number[] = []
  let drawn: DrawTotals = { drawCalls: 0, triangles: 0 }
  performance.mark(LOOP_START_MARK)
  for (let index = 0; index < window.steps; index++) {
    const started = performance.now()
    drawn = window.step()
    await window.sync()
    frameMs.push(performance.now() - started)
    window.observe()
  }
  performance.mark(LOOP_END_MARK)
  return { frameMs, ...drawn }
}

/** Native RAF resets frame counters; hold that reset during controlled rendering. */
export function holdRendererCounters(renderer: { readonly info: object }): () => void {
  const info = renderer.info
  if (!('autoReset' in info) || typeof info.autoReset !== 'boolean') {
    throw new Error('bench: renderer.info.autoReset is unavailable')
  }
  const original = info.autoReset
  info.autoReset = false
  return () => { info.autoReset = original }
}
