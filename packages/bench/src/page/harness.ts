import {
  Game,
  RUNTIME_BRIDGE_PROTOCOL_VERSION,
  RUNTIME_BRIDGE_SYMBOL,
  THREE,
  loadScene,
  type Entity,
  type RenderBackend,
  type RuntimeBridge,
  type RuntimeBridgeActivation,
} from '@waica/engine'
import { CreationTracker, census } from '../census.ts'
import { captureRenderer, countDraws, syncGpu, type BenchRenderer } from '../draw-counter.ts'
import type { PageScenarioReport, ScenarioName } from '../results.ts'
import type { ShadowLightsReport } from '../shadow-lights.ts'
import { holdRendererCounters, measureWindow } from '../measurement-window.ts'
import { readRendererMemory } from '../shadow-resources.ts'
import { SHADOW_RESOURCE_SCENARIO } from '../shadow-workload.ts'
import { measureLimitedShadows } from './limited-shadows.ts'
import { activeWebglRenderer, describeRenderer } from './renderer-probe.ts'
import { planFor, type ScenarioPlan } from './scenarios.ts'
import { runShadowResourceProbe } from './shadow-resource-probe.ts'

/**
 * Installs the Runtime Bridge activation hook before the Game starts, so
 * the Game registers a paused bridge (ADR 0006) and every frame advances
 * exactly one Simulation Step on request — never by the wall clock.
 */
function captureRuntimeBridge(): () => RuntimeBridge {
  let captured: RuntimeBridge | null = null
  const activation: RuntimeBridgeActivation = {
    protocolVersion: RUNTIME_BRIDGE_PROTOCOL_VERSION,
    register: (bridge) => {
      captured = bridge
    },
    unregister: () => {
      captured = null
    },
  }
  ;(globalThis as Record<PropertyKey, unknown>)[RUNTIME_BRIDGE_SYMBOL] = activation
  return () => {
    if (Reflect.get(globalThis, RUNTIME_BRIDGE_SYMBOL) !== activation) throw new Error('bench: Runtime Bridge activation is unavailable')
    if (!captured) throw new Error('bench: the Game did not register a Runtime Bridge')
    return captured
  }
}

function gameCanvas(): HTMLCanvasElement {
  const canvas = document.getElementById('game')
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('bench: #game canvas missing')
  return canvas
}

/** Captures the Game's renderer without leaving the prototype patched on setup failure. */
function createScenarioGame(): { game: Game; renderer: BenchRenderer } {
  const capture = captureRenderer(THREE.WebGPURenderer.prototype)
  let game: Game | undefined
  try {
    game = new Game({ canvas: gameCanvas() })
    const renderer = capture.current
    if (!renderer) throw new Error('bench: the Game built no WebGPURenderer')
    return { game, renderer }
  } catch (error) {
    game?.dispose()
    throw error
  } finally {
    capture.uninstall()
  }
}

/** Waits for the Render Backend (ADR 0025), then loads the scene with Assets Ready. */
async function prepareScenarioGame(game: Game, plan: ScenarioPlan): Promise<void> {
  await game.ready()
  await game.assets.preload(plan.preload)
  let step = 0
  game.onUpdate(() => plan.perStep?.(game, ++step))
  loadScene(game, plan.scene, plan.registry)
  await game.assets.ready()
  const { failed } = game.assets.status
  if (failed > 0) throw new Error(`bench: ${failed} of the scenario's files did not load`)
}

/** Releases the counters, the Game and the bridge hook, each even when the one before it throws. */
function endScenario(game: Game | undefined, release: (() => void) | undefined): void {
  try {
    release?.()
  } finally {
    try { game?.dispose() } finally { Reflect.deleteProperty(globalThis, RUNTIME_BRIDGE_SYMBOL) }
  }
}

interface RunOptions {
  /** `pnpm bench --capture`: a run that succeeds leaves its Game alive, paused on the last measured frame, for the runner to photograph. */
  keepGame?: boolean
  /** `pnpm bench --shadow-lights`: measures the same Game once more, with this limit of lights with shadows. */
  shadowLights?: number | undefined
}

/** Runs one scenario to completion and reports its counters and per-frame wall times. */
export async function runScenario(name: ScenarioName, { keepGame = false, shadowLights }: RunOptions = {}): Promise<PageScenarioReport> {
  const bridge = captureRuntimeBridge()
  let game: Game | undefined
  let release: (() => void) | undefined
  let kept = false
  try {
    const plan = planFor(name)
    const created = createScenarioGame()
    game = created.game
    const renderer = created.renderer
    await prepareScenarioGame(game, plan)
    release = holdRendererCounters(renderer)
    game.start()
    const run: ScenarioRun = { game, renderer, plan, bridge }
    const report = await measureScenario(name, run)
    if (shadowLights !== undefined) report.shadowLights = await limitShadows(run, shadowLights)
    if (name === SHADOW_RESOURCE_SCENARIO) report.resources = await runShadowResourceProbe({ game, renderer, bridge: bridge() })
    kept = keepGame
    return report
  } finally {
    if (!kept) endScenario(game, release)
  }
}

function renderWarmup(game: Game, bridge: () => RuntimeBridge): void {
  const before = bridge().metadata()
  if (before.mode !== 'paused') throw new Error('bench: warmup requires a paused Runtime Bridge')
  game.start()
  const after = bridge().metadata()
  if (after.mode !== 'paused' || after.frame !== before.frame || after.simulationTime !== before.simulationTime) {
    throw new Error('bench: warmup render changed Runtime Bridge state')
  }
}

interface ScenarioRun {
  readonly game: Game
  readonly renderer: BenchRenderer
  readonly plan: ScenarioPlan
  readonly bridge: () => RuntimeBridge
}

/** The Render Backend, there since the ready() that prepareScenarioGame awaited (ADR 0025). */
function backendOf(game: Game): RenderBackend {
  if (!game.backend) throw new Error('bench: the Game reports no Render Backend after ready()')
  return game.backend
}

/** The plan's warmup and measured frames; `observe` looks at the scene after each measured one. */
function measureFrames({ game, renderer, plan, bridge }: ScenarioRun, observe: () => void): Promise<{ frameMs: number[]; drawCalls: number }> {
  const backend = backendOf(game)
  const runtime = bridge()
  return measureWindow({
    warmupFrames: plan.warmupFrames ?? 0, steps: plan.steps,
    render: () => renderWarmup(game, bridge),
    step: () => countDraws(renderer, () => runtime.control({ operation: 'step' })),
    sync: () => syncGpu(renderer, backend),
    observe,
  })
}

function limitShadows(run: ScenarioRun, maxLights: number): Promise<ShadowLightsReport> {
  const { game, renderer, bridge } = run
  const backend = backendOf(game)
  return measureLimitedShadows({
    game, maxLights,
    frame: async () => {
      const started = performance.now()
      bridge().control({ operation: 'step' })
      await syncGpu(renderer, backend)
      return performance.now() - started
    },
    measure: () => measureFrames(run, () => {}),
    programs: () => readRendererMemory(renderer).programs ?? 0,
  })
}

async function measureScenario(name: ScenarioName, run: ScenarioRun): Promise<PageScenarioReport> {
  const { game, renderer, plan } = run
  const backend = backendOf(game)
  const tracker = new CreationTracker()
  // Weak, so destroyed entities stay garbage — the harness must not keep
  // alive what the GC numbers measure. Like CreationTracker, it sees an
  // entity only if it is alive at the end of some step.
  const seen = new WeakSet<Entity>()
  let spawned = 0
  const { frameMs, drawCalls } = await measureFrames(run, () => {
    tracker.observe(game.scene)
    for (const entity of game.entities) {
      if (seen.has(entity)) continue
      seen.add(entity)
      spawned++
    }
  })
  const counters = {
    drawCalls,
    ...census(game.scene),
    entitiesSpawned: spawned,
    // Every entity seen and no longer live was destroyed.
    entitiesDestroyed: spawned - game.entities.length,
    ...tracker.totals,
  }
  const description = describeRenderer(backend, renderer, () => activeWebglRenderer(renderer.backend))
  return { scenario: name, backend, renderer: description, counters, frameMs, ...(plan.shadow ? { shadow: plan.shadow } : {}) }
}
