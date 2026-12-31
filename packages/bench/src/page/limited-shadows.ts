import { PointLight, SpotLight, type Game } from '@waica/engine'
import type { ShadowLightsReport, ShadowTurnReport } from '../shadow-lights.ts'

/** Enough steps for a shadow to fade out and the next one in, and some to settle. */
const TURN_STEPS = 40
/** Takes a turn from any light of the same scene, whatever their places. */
const STRONGER = 8

interface LimitedShadowsRun {
  readonly game: Game
  readonly maxLights: number
  /** One Simulation Step, drawn and finished by the GPU, in milliseconds. */
  readonly frame: () => Promise<number>
  /** The scenario's own frames, warmup included. */
  readonly measure: () => Promise<{ frameMs: number[]; drawCalls: number }>
  /** How many shader programs three has built so far, freed ones included. */
  readonly programsBuilt: () => number
}

function lightsWaiting(game: Game): (PointLight | SpotLight)[] {
  return game.entities
    .flatMap((entity) => [entity.get(PointLight), entity.get(SpotLight)])
    .filter((light) => light !== undefined)
    .filter((light) => light.castShadows && !game.shadows.isCasting(light))
}

/** Makes a light without a turn win one by shining harder: the picture keeps its objects, so only the turn can build a shader. */
async function passTurn({ game, maxLights, frame, programsBuilt }: LimitedShadowsRun): Promise<ShadowTurnReport | null> {
  const [next] = lightsWaiting(game)
  if (!next || maxLights === 0) return null
  const before = programsBuilt()
  next.intensity *= STRONGER
  const frameMs: number[] = []
  for (let step = 0; step < TURN_STEPS; step += 1) frameMs.push(await frame())
  if (!game.shadows.isCasting(next)) throw new Error('bench: no shadow turn passed to the stronger light')
  return { frameMs, programsBuilt: programsBuilt() - before }
}

/** Limits the shadows of a Game that has just been measured without a limit, and measures it again. Its scene is not touched. */
export async function measureLimitedShadows(run: LimitedShadowsRun): Promise<ShadowLightsReport> {
  run.game.shadows.maxLights = run.maxLights
  const firstFrameMs = await run.frame()
  const { frameMs, drawCalls } = await run.measure()
  return { maxLights: run.maxLights, firstFrameMs, frameMs, drawCalls, turn: await passTurn(run) }
}
