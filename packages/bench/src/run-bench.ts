// `pnpm bench`: builds the benchmark page, runs every scenario in a fresh
// headless Chrome page, prints the results line (RESULTS_MARKER) on stdout
// and a summary on stderr. --check compares counters with baselines/;
// --update-baseline rewrites them. --capture=<folder> measures nothing: it saves
// a screenshot of each reference scene. --shadow-lights=<n> measures the indoor
// room alone, with and without a limit of lights with shadows. Refuses macOS
// unless --local.
import { execFileSync } from 'node:child_process'
import { cpus, platform } from 'node:os'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type Page } from 'playwright-core'
import { build, preview, type PreviewServer } from 'vite'
import { applyBaselineFlags } from './baseline-files.ts'
import { assertPageReport, backendLegs, runBackendMatrix } from './backend-matrix.ts'
import { benchHostRefusal, captureDirectory, captureFile, chromeLaunchArgs, parseBenchArgs, type BenchArgs } from './bench-args.ts'
import { discoverChrome } from './chrome.ts'
import type { BenchPageApi } from './page/bench-global.ts'
import {
  RESULTS_MARKER,
  SCENARIOS,
  resultFromReport,
  shadowTimingDeltas,
  type BenchHost,
  type PageScenarioReport,
  type ScenarioName,
  type ScenarioResult,
} from './results.ts'
import { SHADOW_LIGHTS_VIEW, shadowLightsSummary } from './shadow-lights.ts'
import { CAPTURE_SCENARIOS } from './sweep.ts'
import { frameVerdict } from './timings.ts'
import { parseScenarioResult } from './results-guard.ts'

const packageRoot = fileURLToPath(new URL('../', import.meta.url))
// GC events, plus the page's performance.mark loop bounds (blink.user_timing).
const TRACE_CATEGORIES = ['devtools.timeline', 'v8', 'disabled-by-default-v8.gc', 'blink.user_timing']
/** Playwright's evaluate never times out; a scenario that hangs fails the run instead. */
const SCENARIO_TIMEOUT_MS = 5 * 60 * 1000
/** What --shadow-lights measures: the indoor reference scene (issue #435). */
const ROOM_SCENARIO: ScenarioName = 'indoor-room-1'
const SCENARIO_VIEW = { width: 1280, height: 720 }

/**
 * Rejects after `ms` unless `work` settles first. The race alone does not
 * stop the page's work: withScenarioPage closes the page in its finally, which does.
 */
async function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`bench: ${what} did not finish within ${ms / 1000} s`)), ms)
  })
  try {
    return await Promise.race([work, expired])
  } finally {
    clearTimeout(timer)
  }
}

async function servePage(): Promise<PreviewServer> {
  await build({
    root: packageRoot,
    logLevel: 'warn',
    build: { emptyOutDir: true },
    // One three for the whole bundle (ADR 0027), as in every other Vite config of the repo.
    resolve: { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  })
  return preview({ root: packageRoot, logLevel: 'warn', preview: { host: '127.0.0.1', port: 0 } })
}

function serverUrl(server: PreviewServer): string {
  const url = server.resolvedUrls?.local[0]
  if (!url) throw new Error('bench: the preview server reported no URL')
  return url
}

interface ScenarioPage {
  scenario: ScenarioName
  viewport?: { width: number; height: number }
}

/** Gives `use` a fresh page and the errors it reports while open, then closes it. */
async function withScenarioPage<T>(browser: Browser, { scenario, viewport = SCENARIO_VIEW }: ScenarioPage, use: (page: Page, errors: string[]) => Promise<T>): Promise<T> {
  const page = await browser.newPage({ viewport })
  const errors: string[] = []
  const recordError = (message: string): void => {
    errors.push(message)
    process.stderr.write(`bench: ${scenario}: ${message}\n`)
  }
  page.on('pageerror', (error) => recordError(`page: ${error.stack ?? error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') recordError(`console: ${message.text()}`)
  })
  try {
    return await use(page, errors)
  } finally {
    await page.close()
  }
}

/** Opens the scenario at `address` and waits for its report. */
async function pageReport(page: Page, address: string, scenario: ScenarioName): Promise<PageScenarioReport> {
  // Only wait for navigation to commit: the scenario's synchronous step
  // loop can hold the main thread past goto's 30 s 'load' timeout. Its
  // end is the result promise below, under SCENARIO_TIMEOUT_MS.
  await page.goto(address, { waitUntil: 'commit' })
  // After 'commit' the module may not have run yet: wait in the page for
  // its entry point, then for the result.
  const evaluated = page.evaluate(async () => {
    let api: BenchPageApi | undefined = window.__waicaBench
    while (!api) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      api = window.__waicaBench
    }
    return api.result
  })
  return withDeadline(evaluated, SCENARIO_TIMEOUT_MS, scenario)
}

function runInPage(browser: Browser, url: string, scenario: ScenarioName): Promise<{ report: PageScenarioReport; trace: string; errors: string[] }> {
  return withScenarioPage(browser, { scenario }, async (page, errors) => {
    await browser.startTracing(page, { categories: TRACE_CATEGORIES })
    let report: PageScenarioReport
    let trace: string
    try {
      report = await pageReport(page, `${url}?scenario=${scenario}`, scenario)
    } finally {
      // Stopped on every path, so a failed scenario never leaves tracing on.
      trace = (await browser.stopTracing()).toString('utf8')
    }
    return { report, trace, errors }
  })
}

function commitSha(): string {
  return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: packageRoot, encoding: 'utf8' }).trim()
}

/** The host as Node sees it; the page adds the WebGL renderer per scenario. */
type NodeHost = Omit<BenchHost, 'renderer'>

/** Where a run's results come from: the measured commit and the host that ran it. */
interface Provenance {
  commit: string
  host: NodeHost
  backend: ScenarioResult['backend'] | undefined
  /** `--gpu`: every scenario must report a hardware renderer. */
  gpu: boolean
}

async function runEachScenario(browser: Browser, url: string, provenance: Provenance): Promise<ScenarioResult[]> {
  const results: ScenarioResult[] = []
  let backend = provenance.backend
  for (const scenario of SCENARIOS) {
    const started = performance.now()
    const { report, trace, errors } = await runInPage(browser, url, scenario)
    assertPageReport(report, { scenario, backend, errors, gpu: provenance.gpu })
    backend ??= report.backend
    const result = parseScenarioResult(resultFromReport(report, provenance, trace))
    results.push(result)
    if (scenario === 'navigation-movers-20') {
      process.stderr.write(`bench: ${scenario} (${report.backend}): worst activation frame ${Math.max(...report.frameMs).toFixed(2)} ms\n`)
    }
    // The whole of it, loading and warmup included: what SCENARIO_TIMEOUT_MS limits and the frame times do not show.
    process.stderr.write(`bench: ${scenario} took ${((performance.now() - started) / 1000).toFixed(1)} s\n`)
  }
  return results
}

/** Builds and serves the page while `use` runs. */
async function withPageServer<T>(use: (url: string) => Promise<T>): Promise<T> {
  const server = await servePage()
  try {
    return await use(serverUrl(server))
  } finally {
    await server.close()
  }
}

/** The browser of one leg: its Chrome, its Render Backend (undefined: the browser's choice) and whether it may use the host's GPU. */
interface BrowserLeg {
  executablePath: string
  backend: ScenarioResult['backend'] | undefined
  gpu: boolean
}

async function withBrowser<T>({ executablePath, backend, gpu }: BrowserLeg, use: (browser: Browser) => Promise<T>): Promise<T> {
  const browser = await chromium.launch({ executablePath, headless: true, args: chromeLaunchArgs(gpu, backend) })
  try {
    return await use(browser)
  } finally {
    await browser.close()
  }
}

function runScenarios(host: NodeHost, executablePath: string, args: BenchArgs): Promise<ScenarioResult[]> {
  const commit = commitSha()
  const { gpu } = args
  return withPageServer((url) => runBackendMatrix(args.backend, (backend) =>
    withBrowser({ executablePath, backend, gpu }, (browser) => runEachScenario(browser, url, { commit, host, backend, gpu }))))
}

interface Capture {
  scenario: ScenarioName
  backend: BrowserLeg['backend']
  directory: string
}

/** Saves the scenario's last measured frame, once the report proves the page drew it on `backend` without errors. */
function captureInPage(browser: Browser, url: string, { scenario, backend, directory }: Capture): Promise<void> {
  return withScenarioPage(browser, { scenario }, async (page, errors) => {
    const report = await pageReport(page, `${url}?scenario=${scenario}&capture`, scenario)
    assertPageReport(report, { scenario, backend, errors, gpu: false })
    const file = captureFile(directory, scenario, report.backend)
    await page.screenshot({ path: file })
    process.stdout.write(`bench: saved ${file} (${report.renderer})\n`)
  })
}

function captureScenes(executablePath: string, directory: string, selection: BenchArgs['backend']): Promise<void> {
  return withPageServer(async (url) => {
    for (const backend of backendLegs(selection)) {
      await withBrowser({ executablePath, backend, gpu: false }, async (browser) => {
        for (const scenario of CAPTURE_SCENARIOS) await captureInPage(browser, url, { scenario, backend, directory })
      })
    }
  })
}

/** Measures the indoor room without a limit of lights with shadows and with `lights`, on one page per backend, and prints both. */
function measureShadowLights(executablePath: string, lights: number, { backend: selection, gpu }: BenchArgs): Promise<void> {
  return withPageServer(async (url) => {
    for (const backend of backendLegs(selection)) {
      await withBrowser({ executablePath, backend, gpu }, (browser) =>
        withScenarioPage(browser, { scenario: ROOM_SCENARIO, viewport: SHADOW_LIGHTS_VIEW }, async (page, errors) => {
          const report = await pageReport(page, `${url}?scenario=${ROOM_SCENARIO}&shadow-lights=${lights}`, ROOM_SCENARIO)
          assertPageReport(report, { scenario: ROOM_SCENARIO, backend, errors, gpu })
          process.stdout.write(`${shadowLightsSummary(report).join('\n')}\n`)
        }))
    }
  })
}

function summary(result: ScenarioResult): string {
  const { counters, timings, triangles } = result
  const drawn = triangles === undefined ? '' : `${triangles} triangles, `
  return `${result.scenario} (${result.backend}): ${counters.drawCalls} draw calls, ${drawn}${counters.materials} materials, ${counters.textureSources} texture sources, ${counters.entitiesSpawned} spawned, median ${timings.medianMs.toFixed(2)} ms, p95 ${timings.p95Ms.toFixed(2)} ms, ${frameVerdict(timings.p95Ms)}`
}

async function main(): Promise<void> {
  const args = parseBenchArgs(process.argv.slice(2))
  const refusal = benchHostRefusal(platform(), args)
  if (refusal) {
    process.stderr.write(`${refusal}\n`)
    process.exitCode = 1
    return
  }
  const chrome = discoverChrome()
  if (args.capture !== undefined) {
    await captureScenes(chrome.executablePath, captureDirectory(args.capture, process.env, process.cwd()), args.backend)
    return
  }
  if (args.shadowLights !== undefined) {
    await measureShadowLights(chrome.executablePath, args.shadowLights, args)
    return
  }
  const host: NodeHost = { platform: platform(), cpus: cpus().length, chrome: chrome.version }
  const results = await runScenarios(host, chrome.executablePath, args)
  for (const result of results) process.stderr.write(`${summary(result)}\n`)
  for (const delta of shadowTimingDeltas(results)) {
    process.stderr.write(`${delta.scenario} (${delta.backend}) vs Off: median delta ${delta.medianDeltaMs.toFixed(2)} ms, p95 delta ${delta.p95DeltaMs.toFixed(2)} ms (informational)\n`)
  }
  process.stdout.write(`${RESULTS_MARKER}${JSON.stringify(results)}\n`)
  if (!applyBaselineFlags(results, args)) process.exitCode = 1
}

try {
  await main()
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
}
