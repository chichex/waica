import type { PageScenarioReport } from './results.ts'
import { summarizeFrames } from './timings.ts'

/** The canvas `--shadow-lights` measures on: the size #432 states its target at. */
export const SHADOW_LIGHTS_VIEW = { width: 1920, height: 1080 } as const

/** What `pnpm bench --shadow-lights=N` measures after the frames without a limit, on the same Game (issue #458). */
export interface ShadowLightsReport {
  readonly maxLights: number
  /** The first frame under the limit, which builds again the shaders of what the lights reach. */
  readonly firstFrameMs: number
  /** The same frames as without a limit. */
  readonly frameMs: readonly number[]
  readonly drawCalls: number
  /** A turn that passes from one light to another; null when no light waits for one. */
  readonly turn: ShadowTurnReport | null
}

export interface ShadowTurnReport {
  readonly frameMs: readonly number[]
  /** three's count of shader programs: a turn that builds none leaves it as it was. */
  readonly programs: { readonly before: number; readonly after: number }
}

function frames(frameMs: readonly number[], drawCalls: number): string {
  const { medianMs, p95Ms } = summarizeFrames(frameMs)
  return `median ${medianMs.toFixed(2)} ms, p95 ${p95Ms.toFixed(2)} ms, ${drawCalls} draw calls`
}

function turnLine(turn: ShadowTurnReport | null): string {
  if (!turn) return 'no light waits for a turn: no turn to pass'
  const { before, after } = turn.programs
  const built = after === before ? 'no shader built' : 'SHADERS BUILT'
  const { medianMs } = summarizeFrames(turn.frameMs)
  return `a turn passes to another light: longest frame ${Math.max(...turn.frameMs).toFixed(2)} ms, median ${medianMs.toFixed(2)} ms, programs ${before} -> ${after} (${built})`
}

/** The report as lines to read. */
export function shadowLightsSummary({ scenario, backend, renderer, frameMs, counters, shadowLights }: PageScenarioReport): string[] {
  if (!shadowLights) throw new Error(`bench: ${scenario} reported no --shadow-lights measurement`)
  const { width, height } = SHADOW_LIGHTS_VIEW
  return [
    `${scenario} at ${width}x${height} on ${backend} (${renderer})`,
    `  no limit:      ${frames(frameMs, counters.drawCalls)}`,
    `  maxLights ${shadowLights.maxLights}:   ${frames(shadowLights.frameMs, shadowLights.drawCalls)}`,
    `  first frame under the limit: ${shadowLights.firstFrameMs.toFixed(2)} ms (it builds the shaders again)`,
    `  ${turnLine(shadowLights.turn)}`,
  ]
}
