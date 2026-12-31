import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import {
  access,
  appendFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { stdioRpc } from './stdio-rpc.mjs'
import { runAssetPrepareLeg } from './runtime-e2e-asset-prepare.mjs'
import { runLightingLeg } from './runtime-e2e-lighting.mjs'
import { runPixelPerfectLeg } from './runtime-e2e-pixel-perfect.mjs'
import { runPlatformerSlopesLeg } from './runtime-e2e-platformer-slopes.mjs'
import { runEditor3dLeg } from './runtime-e2e-editor-3d.mjs'
import { runEditorFallbackLeg } from './runtime-e2e-editor-fallback.mjs'
import { runThirdPartyArchetypeLeg } from './runtime-e2e-third-party-archetype.mjs'
import { runWebExportLeg } from './runtime-e2e-web-export.mjs'
import { runThirdPersonLeg } from './runtime-e2e-third-person.mjs'
import { runThirdPersonEnvironmentLeg } from './runtime-e2e-third-person-environment.mjs'
import { runShadowLeg } from './runtime-e2e-shadows.mjs'
import { assertHostGpu } from './runtime-e2e-render-legs.mjs'

const execFileAsync = promisify(execFile)
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const CHROME_CANDIDATES = process.platform === 'darwin'
  ? [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ]
  : [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    ]

async function probeChrome(candidate) {
  await access(candidate)
  const canonical = await realpath(candidate)
  const { stdout, stderr } = await execFileAsync(canonical, ['--version'])
  return { executablePath: canonical, version: `${stdout}${stderr}`.trim() }
}

/**
 * The browser the e2e drives. `WAICA_E2E_CHROME` names one explicitly (CI pins a Chrome for Testing
 * build, issue #262) and is never second-guessed: if it does not run, that is the failure, and no
 * other browser is tried. Without it, the first system Chrome/Chromium found is used.
 */
export async function discoverChrome(env = process.env) {
  const pinned = env.WAICA_E2E_CHROME
  if (pinned) {
    try {
      return await probeChrome(pinned)
    } catch (error) {
      throw new Error(`WAICA_E2E_CHROME=${pinned} is not a runnable browser: ${error.message}`, { cause: error })
    }
  }
  for (const candidate of CHROME_CANDIDATES) {
    try {
      return await probeChrome(candidate)
    } catch {
      // A missing compatible browser is a gate failure, never a skip.
    }
  }
  throw new Error(
    `No compatible system Chrome/Chromium found. Checked: ${CHROME_CANDIDATES.join(', ')}`,
  )
}

async function filesBelow(root, relative = '') {
  const directory = path.join(root, relative)
  const entries = await readdir(directory, { withFileTypes: true })
  const nested = await Promise.all(entries
    .filter((entry) => entry.name !== 'node_modules')
    .map((entry) => {
      const next = path.join(relative, entry.name)
      return entry.isDirectory() ? filesBelow(root, next) : [next]
    }))
  return nested.flat().sort()
}

async function sourceHash(project) {
  const hash = createHash('sha256')
  for (const relative of await filesBelow(project)) {
    hash.update(relative)
    hash.update('\0')
    hash.update(await readFile(path.join(project, relative)))
    hash.update('\0')
  }
  return hash.digest('hex')
}

async function findPackageRoot(entry, expectedName) {
  for (let current = path.dirname(entry); ; current = path.dirname(current)) {
    try {
      const manifest = JSON.parse(await readFile(path.join(current, 'package.json'), 'utf8'))
      if (manifest.name === expectedName) return current
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    const parent = path.dirname(current)
    if (parent === current) throw new Error(`Cannot locate package root for ${expectedName}`)
  }
}

async function copyPackage(source, destination) {
  await mkdir(path.dirname(destination), { recursive: true })
  const sourceNodeModules = path.join(source, 'node_modules')
  await cp(source, destination, {
    recursive: true,
    dereference: true,
    filter: (candidate) =>
      candidate !== sourceNodeModules && !candidate.startsWith(`${sourceNodeModules}${path.sep}`),
  })
}

async function materializeRuntimeDependencies(project, engineRoot) {
  const engineDestination = path.join(project, 'node_modules/@waica/engine')
  await copyPackage(engineRoot, engineDestination)
  const requireFromEngine = createRequire(path.join(engineRoot, 'package.json'))
  // What an install puts next to @waica/engine: three, and the Rapier wasm a 3D scene imports on demand.
  for (const dependency of ['three', '@dimforge/rapier3d-deterministic-compat']) {
    const dependencyRoot = await findPackageRoot(requireFromEngine.resolve(dependency), dependency)
    await copyPackage(dependencyRoot, path.join(project, 'node_modules', ...dependency.split('/')))
  }
}

function quoteForPackageScript(value) {
  return JSON.stringify(value)
}

async function makeFixture({ parent, engineRoot, viteBin, negative = false, projection = false }) {
  const prefix = negative
    ? 'waica-no-game-'
    : projection
      ? 'waica-projection-'
      : 'waica-runtime-'
  const project = await mkdtemp(path.join(parent, prefix))
  const engineManifest = JSON.parse(await readFile(path.join(engineRoot, 'package.json'), 'utf8'))
  const packageJson = {
    name: path.basename(project),
    private: true,
    type: 'module',
    scripts: { dev: `node ${quoteForPackageScript(viteBin)}` },
    dependencies: { '@waica/engine': engineManifest.version },
  }
  const index = `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <style>
      html, body { margin: 0; width: 100%; height: 100%; background: rgb(0, 0, 255); }
      #game-host { position: relative; width: 320px; height: 180px; }
      #game { display: block; width: 320px; height: 180px; }
      #unrelated { position: absolute; left: 400px; top: 0; width: 20px; height: 20px; background: lime; }
    </style>
  </head>
  <body>
    <div id="game-host"><canvas id="game"></canvas></div>
    <div id="unrelated"></div>
    <script type="module" src="/src/main.ts"></script>
  </body>
</html>
`
  const main = negative
    ? `throw new Error('fixture exploded before Game.start()')\n`
    : projection
      ? `import { Component, DynamicBody, Game, Tilemap, loadScene } from '@waica/engine'

class ControlProbe extends Component {
  static componentName = 'ControlProbe'

  onUpdate() {
    const body = this.entity.get(DynamicBody)
    if (body) body.vx = this.game.input.held('right') ? 6 : 0
  }

  inspectState() {
    return {
      renderPosition: {
        x: this.entity.node.position.x,
        y: this.entity.node.position.y,
      },
    }
  }
}

const canvas = document.querySelector('#game')
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('missing game canvas')
const game = new Game({
  canvas,
  resolution: { width: 320, height: 180 },
  bindings: { right: [] },
})
loadScene(
  game,
  {
    waicaScene: 3,
    render: { projection: 'isometric' },
    entities: [
      {
        name: 'Map',
        position: [2, 0],
        components: [
          {
            type: 'Tilemap',
            props: {
              color: 0xff5533,
              mapWidth: 1,
              mapHeight: 1,
              cells: [0],
              solidTiles: [0],
            },
          },
        ],
      },
      {
        name: 'Player',
        position: [0, 0.5],
        components: [
          { type: 'ControlProbe' },
          { type: 'DynamicBody', props: { width: 1, height: 1 } },
        ],
      },
    ],
  },
  { components: { ControlProbe, DynamicBody, Tilemap } },
)
// A host awaits the renderer before its first frame (ADR 0025).
await game.ready()
game.start()
`
      : `import { Component, Game } from '@waica/engine'

class Mover extends Component {
  static componentName = 'Mover'
  distance = 0
  speed = 60

  onUpdate(dt) {
    if (!this.game.input.held('right')) return
    this.distance += this.speed * dt
    this.entity.position.x = this.distance
    this.game.stats.set('distance', this.distance)
  }
}

const canvas = document.querySelector('#game')
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('missing game canvas')
const game = new Game({
  canvas,
  resolution: { width: 320, height: 180 },
  bindings: { right: [] },
  stats: { distance: 0 },
})
game.ui.define('probe', '<style>#pixel { position:absolute; left:8px; top:8px; width:24px; height:24px; background:rgb(255,0,0) }</style><div id="pixel"></div>')
game.ui.show('probe')
const mover = game.spawn('Player')
mover.add(Mover)
// A host awaits the renderer before its first frame (ADR 0025).
await game.ready()
game.start()
`
  await mkdir(path.join(project, 'src'), { recursive: true })
  await writeFile(path.join(project, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`)
  await writeFile(path.join(project, 'index.html'), index)
  await writeFile(path.join(project, 'src/main.ts'), main)
  await writeFile(
    path.join(project, 'src/game.json'),
    `${JSON.stringify({ waicaGame: 1, resolution: { mode: 'fixed', width: 320, height: 180 } }, null, 2)}\n`,
  )
  await materializeRuntimeDependencies(project, engineRoot)
  return { project, index }
}

function plainResult(result) {
  if ('toolResult' in result) throw new Error('Unexpected MCP task result')
  return result
}

function jsonText(result) {
  const plain = plainResult(result)
  const text = plain.content.find((item) => item.type === 'text')
  if (!text || text.type !== 'text') throw new Error(`Missing JSON text block: ${JSON.stringify(result)}`)
  return JSON.parse(text.text)
}

/**
 * Issue #262: the browser, not the engine. With the SwiftShader WebGPU adapter, some Chrome builds
 * throw this from three's attribute upload a few frames into the top-down leg: Chrome for Testing
 * 148, Chrome 150, 158.0.8127.107 and 160.0.8195.19 do (every run), while 153, 157, 158.0.8127.88
 * and 158.0.8127.91 pass. CI pins a passing build through WAICA_E2E_CHROME instead of taking
 * whatever Chrome the runner image carries.
 */
const BROWSER_CANNOT_MAP_GPU_BUFFERS = /createBuffer failed, size \(\d+\) is too large for the implementation when mappedAtCreation == true/

/** Why a failed step fails the leg: a browser without usable WebGPU is named as such, never skipped. */
function stepFailureMessage(result) {
  const detail = JSON.stringify(result.structuredContent ?? result.content)
  if (!BROWSER_CANNOT_MAP_GPU_BUFFERS.test(detail)) return `control_runtime step failed: ${detail}`
  return 'WebGPU not available on this host: this browser cannot create a mapped GPU buffer (seen with Chrome 148, 150, 158.0.8127.107 and 160; '
    + `158.0.8127.88 passes, issue #262). Point WAICA_E2E_CHROME at a passing build to verify the WebGPU leg here. The step failed with: ${detail}`
}

export async function call(client, name, args, timeout = 60_000) {
  const result = plainResult(await client.callTool(
    { name, arguments: args },
    undefined,
    { timeout },
  ))
  if (name === 'start_project' && result.isError === undefined) assertLegBackend(client, result.structuredContent)
  // Issue #262: a step that fails part-way (a frame that cannot draw) must fail the leg with
  // its own error, never leave a later position assertion to report fewer Simulation Steps.
  if (name === 'control_runtime' && args.operation === 'step' && result.isError !== undefined) {
    assert.fail(stepFailureMessage(result))
  }
  return result
}

// Issue #140 (CA-9, ADR 0025): each leg's switches leave Chrome exactly one Render Backend
// (scripts/runtime-e2e-render-legs.mjs); every Run Session of a leg must report that one.
const legBackends = new WeakMap()

function assertLegBackend(client, started) {
  const expected = legBackends.get(client)
  if (!expected) return
  assert.equal(
    started?.initialSnapshot?.backend,
    expected,
    `this e2e leg's Run Session must draw through ${expected}; got ${JSON.stringify(started?.initialSnapshot?.backend)}`,
  )
}

function legEnvironment(renderLeg) {
  // A `--gpu` leg's Vulkan driver selection reaches the MCP's own Chrome too (issue #304).
  return renderLeg ? { WAICA_RUNTIME_CHROME_ARGS: JSON.stringify(renderLeg.chromeArgs), ...renderLeg.env } : {}
}

async function waitFor(check, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() <= deadline) {
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`)
}

async function assertUrlClosed(url) {
  await waitFor(async () => {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(150) })
      await response.body?.cancel()
      return false
    } catch {
      return true
    }
  }, 5_000, `closed port ${url}`)
}

/** Starts a Run Session over a fresh raw `waica mcp` child and returns its URL. */
async function startOverRawStdio(child, { project, chrome, renderLeg }) {
  const rpc = stdioRpc(child)
  await rpc.request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'waica-signal-shutdown-e2e', version: '1.0.0' },
  })
  rpc.notify('notifications/initialized')
  const start = await rpc.request('tools/call', {
    name: 'start_project',
    arguments: {
      project_path: project,
      browser_executable_path: chrome.executablePath,
      timeout_ms: 15_000,
    },
  })
  assert.equal(start.isError, undefined, `start_project failed: ${JSON.stringify(start)}`)
  if (renderLeg) assert.equal(start.structuredContent.initialSnapshot?.backend, renderLeg.backend)
  return start.structuredContent.url
}

/** Sends SIGTERM and resolves the exit, or `{ timedOut: true }` after 8 s. */
async function signalAndWait(child, exited) {
  const signalledAt = Date.now()
  child.kill('SIGTERM')
  const exit = await Promise.race([
    exited,
    new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), 8_000)),
  ])
  return { exit, shutdownMs: Date.now() - signalledAt }
}

/**
 * CA-10 (issue #100): SIGTERM on the real stdio server closes its Run
 * Session (dev server and browser) and exits 0 within the 5 s deadline.
 */
async function runSignalShutdownLeg({ root, cliPath, project, chrome, renderLeg }) {
  const child = spawn(process.execPath, [cliPath, 'mcp'], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...legEnvironment(renderLeg) },
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString()
  })
  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })))
  try {
    const url = await startOverRawStdio(child, { project, chrome, renderLeg })
    const { exit, shutdownMs } = await signalAndWait(child, exited)
    assert.deepEqual(exit, { code: 0, signal: null }, `SIGTERM must exit 0: ${JSON.stringify(exit)}`)
    assert.ok(shutdownMs < 5_500, `shutdown took ${shutdownMs} ms, past the 5 s deadline`)
    await assertUrlClosed(url)
    return { signalShutdownMs: shutdownMs }
  } catch (error) {
    throw new Error(`${error.message}\nsignal-shutdown MCP stderr:\n${stderr}`, { cause: error })
  } finally {
    child.kill('SIGKILL')
  }
}

function pngDimensions(data) {
  const png = Buffer.from(data, 'base64')
  assert.deepEqual(png.subarray(0, 8), PNG_SIGNATURE, 'screenshot must have a PNG signature')
  return { png, width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

async function samplePixel(playwright, executablePath, base64, x, y) {
  const browser = await playwright.chromium.launch({ executablePath, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 180 }, deviceScaleFactor: 1 })
    return await page.evaluate(async ({ base64, x, y }) => {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')
      if (!context) throw new Error('missing 2d context')
      context.drawImage(image, 0, 0)
      return [...context.getImageData(x, y, 1, 1).data]
    }, { base64, x, y })
  } finally {
    await browser.close()
  }
}

// The three functions below run in the page, serialized by page.evaluate:
// the browser's own globals decode the PNGs, defined once per page.
function installPngDecoder() {
  globalThis.decodePng = async (base64) => {
    const image = new globalThis.Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')
    if (!context) throw new Error('missing 2d context')
    context.drawImage(image, 0, 0)
    return context.getImageData(0, 0, canvas.width, canvas.height)
  }
}

async function rangeInPage({ base64 }) {
  const { data } = await globalThis.decodePng(base64)
  const min = [255, 255, 255, 255]
  const max = [0, 0, 0, 0]
  for (let index = 0; index < data.length; index += 4) {
    for (let channel = 0; channel < 4; channel += 1) {
      min[channel] = Math.min(min[channel], data[index + channel])
      max[channel] = Math.max(max[channel], data[index + channel])
    }
  }
  return { min, max }
}

async function compareInPage({ left, right }) {
  const a = await globalThis.decodePng(left)
  const b = await globalThis.decodePng(right)
  if (a.width !== b.width || a.height !== b.height) {
    return { width: a.width, height: a.height, otherWidth: b.width, otherHeight: b.height, differing: -1 }
  }
  let differing = 0
  let first = null
  let varied = false
  for (let index = 0; index < a.data.length; index += 4) {
    if (!varied && a.data.subarray(index, index + 4).some((value, channel) => value !== a.data[channel])) varied = true
    const leftPixel = [...a.data.subarray(index, index + 4)]
    const rightPixel = [...b.data.subarray(index, index + 4)]
    if (leftPixel.every((value, channel) => value === rightPixel[channel])) continue
    differing += 1
    if (!first) first = { x: (index / 4) % a.width, y: Math.floor(index / 4 / a.width), left: leftPixel, right: rightPixel }
  }
  return { width: a.width, height: a.height, differing, first, varied }
}

/**
 * One headless page that decodes PNG screenshots to RGBA in place and
 * answers questions about them, so several checks share one Chrome launch:
 * `range` (per-channel min/max) and `compare` (pixel-by-pixel RGBA: how many
 * differ, the first that does, whether the left one varies). Close it when done.
 */
async function openPngInspector(playwright, executablePath) {
  const browser = await playwright.chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 320, height: 180 }, deviceScaleFactor: 1 })
  await page.evaluate(installPngDecoder)
  return {
    range: (base64) => page.evaluate(rangeInPage, { base64 }),
    compare: (left, right) => page.evaluate(compareInPage, { left, right }),
    /** Any other question, run in the same decoding page (see runtime-e2e-lighting.mjs). */
    evaluate: (question, argument) => page.evaluate(question, argument),
    close: () => browser.close(),
  }
}

/** Per-channel minimum and maximum over every pixel of a PNG screenshot. */
async function pixelRange(playwright, executablePath, base64) {
  const inspector = await openPngInspector(playwright, executablePath)
  try {
    return await inspector.range(base64)
  } finally {
    await inspector.close()
  }
}

function assertScreenshot(
  result,
  expectedMode,
  expectedDimensions = { width: 320, height: 180 },
) {
  assert.equal(result.isError, undefined, `capture_screenshot failed: ${JSON.stringify(result)}`)
  const text = result.content.find((item) => item.type === 'text')
  const image = result.content.find((item) => item.type === 'image')
  assert.ok(text && text.type === 'text', 'screenshot must contain one metadata text block')
  assert.ok(image && image.type === 'image', 'screenshot must contain one image block')
  assert.equal(image.mimeType, 'image/png')
  const parsed = JSON.parse(text.text)
  assert.deepEqual(parsed, result.structuredContent, 'text and structured screenshot metadata must match')
  assert.equal(parsed.mode, expectedMode)
  assert.ok(!text.text.includes(image.data), 'metadata text must not duplicate PNG base64')
  assert.ok(!JSON.stringify(result.structuredContent).includes(image.data), 'structured metadata must not duplicate PNG base64')
  const dimensions = pngDimensions(image.data)
  assert.deepEqual(
    { width: dimensions.width, height: dimensions.height },
    expectedDimensions,
  )
  return { metadata: parsed, image: image.data }
}

async function runHappyPath({
  client,
  project,
  chrome,
  playwright,
  includeReload,
  includeAlias,
}) {
  const canonicalProject = await realpath(project)
  const before = await sourceHash(project)
  const start = await call(client, 'start_project', {
    project_path: project,
    browser_executable_path: chrome.executablePath,
    timeout_ms: 15_000,
  })
  assert.equal(start.isError, undefined, `start_project failed: ${JSON.stringify(start)}`)
  const started = start.structuredContent
  assert.equal(started.projectPath, canonicalProject)
  assert.equal(started.reused, false)
  assert.deepEqual(started.viewport, { width: 320, height: 180 })
  assert.equal(started.bridgeVersion, 1)
  assert.equal(started.mode, 'paused')
  assert.equal(started.frame, 0)
  assert.equal(started.simulationTime, 0)
  assert.deepEqual(started.provenance, [
    { package: '@waica/engine', version: started.engineVersion, source: 'project' },
  ])
  // Issue #76 (CA-10, CA-12): readiness is Assets Ready under the 'assets'
  // capability, and every runtime result carries the numbers.
  assert.deepEqual(
    started.assets,
    { pending: 0, loaded: 0, failed: 0 },
    'a fixture with no textures reports settled, empty assets at readiness',
  )
  const initialPlayer = started.initialSnapshot.entities.find((entity) => entity.name === 'Player')
  assert.ok(initialPlayer, 'initial snapshot must contain Player')
  assert.equal(initialPlayer.transform.position.x, 0)
  assert.equal(await sourceHash(project), before, 'start_project must not edit Project source')

  if (includeAlias) {
    const alias = `${project}-alias`
    await symlink(project, alias, process.platform === 'win32' ? 'junction' : 'dir')
    try {
      const reused = await call(client, 'start_project', {
        project_path: alias,
        browser_executable_path: chrome.executablePath,
      })
      assert.equal(reused.structuredContent.reused, true)
      assert.equal(reused.structuredContent.projectPath, canonicalProject)
    } finally {
      await rm(alias, { recursive: true, force: true })
    }
  }

  const pausedShot = assertScreenshot(
    await call(client, 'capture_screenshot', { project_path: project }),
    'paused',
  )
  const pixel = await samplePixel(playwright, chrome.executablePath, pausedShot.image, 16, 16)
  assert.ok(
    pixel[0] > 240 && pixel[1] < 15 && pixel[2] < 15 && pixel[3] === 255,
    `paused screenshot must include the red HTML UI overlay; sampled ${pixel.join(',')}`,
  )

  await call(client, 'control_runtime', {
    project_path: project,
    operation: 'hold',
    action: 'right',
  })
  const stepped = await call(client, 'control_runtime', {
    project_path: project,
    operation: 'step',
    frames: 3,
  })
  assert.equal(stepped.structuredContent.frame, 3)
  assert.equal(stepped.structuredContent.simulationTime, 0.05)
  assert.deepEqual(stepped.structuredContent.heldActions, ['right'])
  await call(client, 'control_runtime', {
    project_path: project,
    operation: 'release',
    action: 'right',
  })
  const inspected = await call(client, 'inspect_runtime', {
    project_path: project,
    entity_names: ['Player'],
    component_types: ['Mover'],
  })
  const player = inspected.structuredContent.snapshot.entities[0]
  assert.equal(inspected.structuredContent.frame, 3)
  assert.equal(player.transform.position.x, 3)
  assert.equal(player.components[0].state.distance, 3)

  const resumed = await call(client, 'control_runtime', {
    project_path: project,
    operation: 'resume',
  })
  assert.equal(resumed.structuredContent.mode, 'real-time')
  const realtimeShot = assertScreenshot(
    await call(client, 'capture_screenshot', { project_path: project }),
    'real-time',
  )
  assert.equal(realtimeShot.metadata.bridgeVersion, 1)
  const realtimePixel = await samplePixel(
    playwright,
    chrome.executablePath,
    realtimeShot.image,
    16,
    16,
  )
  assert.ok(
    realtimePixel[0] > 240 && realtimePixel[1] < 15 && realtimePixel[2] < 15 && realtimePixel[3] === 255,
    `real-time screenshot must include the red HTML UI overlay; sampled ${realtimePixel.join(',')}`,
  )
  await call(client, 'control_runtime', { project_path: project, operation: 'pause' })

  if (includeReload) {
    const indexFile = path.join(project, 'index.html')
    const originalIndex = await readFile(indexFile, 'utf8')
    await appendFile(indexFile, '\n<!-- force full reload -->\n')
    await waitFor(async () => {
      const response = await call(client, 'inspect_runtime', { project_path: project })
      if (response.isError) return false
      return response.structuredContent.frame === 0 &&
        response.structuredContent.snapshot.entities.some((entity) =>
          entity.name === 'Player' && entity.transform.position.x === 0)
    }, 15_000, 'fresh paused baseline after reload')
    await writeFile(indexFile, originalIndex)
    await waitFor(async () => {
      const response = await call(client, 'inspect_runtime', { project_path: project })
      return !response.isError && response.structuredContent.frame === 0
    }, 15_000, 'fresh baseline after restoring source')
    assert.equal(await sourceHash(project), before, 'reload exercise must restore Project source byte-for-byte')
  }

  const stopped = await call(client, 'stop_project', { project_path: project })
  assert.deepEqual(stopped.structuredContent, { projectPath: canonicalProject, stopped: true })
  await assertUrlClosed(started.url)
  const stoppedAgain = await call(client, 'stop_project', { project_path: project })
  assert.deepEqual(stoppedAgain.structuredContent, { projectPath: canonicalProject, stopped: false })
  assert.equal(await sourceHash(project), before, 'the complete Run Session must leave source unchanged')

  return {
    url: started.url,
    engineVersion: started.engineVersion,
    pausedPngBytes: Buffer.from(pausedShot.image, 'base64').byteLength,
    realtimePngBytes: Buffer.from(realtimeShot.image, 'base64').byteLength,
  }
}

async function runProjectionLeg({ client, project, chrome }) {
  const start = await call(client, 'start_project', {
    project_path: project,
    browser_executable_path: chrome.executablePath,
    timeout_ms: 15_000,
  })
  assert.equal(start.isError, undefined, `projection start_project failed: ${JSON.stringify(start)}`)
  assert.equal(start.structuredContent.mode, 'paused')
  assert.equal(start.structuredContent.assets?.pending, 0, 'projection readiness must be Assets Ready')
  const initial = start.structuredContent.initialSnapshot.entities.find(
    (entity) => entity.name === 'Player',
  )
  assert.ok(initial, 'projection initial snapshot must contain Player')
  assert.deepEqual(
    { x: initial.transform.position.x, y: initial.transform.position.y },
    { x: 0, y: 0.5 },
    'projection snapshot starts in logical coordinates',
  )

  await call(client, 'control_runtime', {
    project_path: project,
    operation: 'hold',
    action: 'right',
  })
  await call(client, 'control_runtime', {
    project_path: project,
    operation: 'step',
    frames: 60,
  })
  await call(client, 'control_runtime', {
    project_path: project,
    operation: 'release',
    action: 'right',
  })
  await call(client, 'control_runtime', {
    project_path: project,
    operation: 'step',
    frames: 1,
  })

  const inspected = await call(client, 'inspect_runtime', {
    project_path: project,
    entity_names: ['Player'],
    component_types: ['ControlProbe'],
  })
  const player = inspected.structuredContent.snapshot.entities[0]
  assert.ok(player, 'projection snapshot must contain Player after stepping')
  assert.ok(
    Math.abs(player.transform.position.x - 1.5) < 0.001,
    `logical player must stop flush at tile face; got x=${player.transform.position.x}`,
  )
  assert.equal(player.transform.position.y, 0.5)
  const renderPosition = player.components[0]?.state?.renderPosition
  assert.ok(renderPosition, 'ControlProbe must expose node.position')
  assert.ok(
    Math.abs(renderPosition.x - (player.transform.position.x - player.transform.position.y)) < 1e-9,
    'render x must equal projectIsometric(logical position).x',
  )
  assert.ok(
    Math.abs(renderPosition.y + (player.transform.position.x + player.transform.position.y) / 2) < 1e-9,
    'render y must equal projectIsometric(logical position).y',
  )

  const shot = assertScreenshot(
    await call(client, 'capture_screenshot', { project_path: project }),
    'paused',
  )
  const stopped = await call(client, 'stop_project', { project_path: project })
  assert.equal(stopped.structuredContent.stopped, true)
  await assertUrlClosed(start.structuredContent.url)
  return {
    projectionUrl: start.structuredContent.url,
    projectionPngBytes: Buffer.from(shot.image, 'base64').byteLength,
  }
}

/**
 * The topdown leg: a real generated Project (create_project archetype:
 * 'topdown') through the same Run Session — semantic move input must move
 * the player AND the directional animation contract must respond: walking
 * east plays walk-e, reversing keeps the east art mirrored (flipX) with
 * the motor facing west.
 */
async function runTopdownLeg({ client, root, parent, chrome, viteBin, engineRoot }) {
  const project = path.join(parent, 'waica-topdown')
  const created = await call(client, 'create_project', {
    project_path: project,
    start: 'demo',
    archetype: 'topdown',
  })
  assert.equal(created.isError, undefined, `create_project(topdown) failed: ${JSON.stringify(created)}`)

  // The generated dev script expects an installed toolchain; the fixture
  // runs the workspace vite (its empty config is equivalent to defaults) and
  // drops the devDependencies so the readiness dependency check only sees
  // the @waica libraries materialized below.
  const manifestPath = path.join(project, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.scripts.dev = `node ${quoteForPackageScript(viteBin)}`
  delete manifest.devDependencies
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  await rm(path.join(project, 'vite.config.ts'), { force: true })
  await materializeRuntimeDependencies(project, engineRoot)
  for (const directory of ['behaviors', 'archetype-topdown']) {
    await copyPackage(
      path.join(root, 'packages', directory),
      path.join(project, 'node_modules/@waica', directory),
    )
  }

  const start = await call(client, 'start_project', {
    project_path: project,
    browser_executable_path: chrome.executablePath,
    timeout_ms: 15_000,
  })
  assert.equal(start.isError, undefined, `topdown start_project failed: ${JSON.stringify(start)}`)
  assert.equal(start.structuredContent.mode, 'paused')
  assert.ok(
    start.structuredContent.initialSnapshot.entities.some((entity) => entity.name === 'Player'),
    'topdown initial snapshot must contain Player',
  )
  // Issue #76 (CA-12): the demo's art settled before readiness, none of it failed.
  assert.equal(start.structuredContent.assets?.pending, 0, 'topdown readiness must be Assets Ready')
  assert.equal(start.structuredContent.assets?.failed, 0, 'no topdown texture may fail to load')

  const inspectPlayer = async () => {
    const inspected = await call(client, 'inspect_runtime', {
      project_path: project,
      entity_names: ['Player'],
    })
    const player = inspected.structuredContent.snapshot.entities[0]
    assert.ok(player, 'topdown snapshot must contain Player')
    const state = (type) => player.components.find((component) => component.type === type)?.state
    return {
      position: player.transform.position,
      motor: state('TopDownMotor'),
      sprite: state('AnimatedSprite'),
    }
  }

  const hold = (action) =>
    call(client, 'control_runtime', { project_path: project, operation: 'hold', action })
  const release = (action) =>
    call(client, 'control_runtime', { project_path: project, operation: 'release', action })
  const step = () =>
    call(client, 'control_runtime', {
      project_path: project,
      operation: 'step',
      frames: 30,
    })

  const baseline = await inspectPlayer()
  assert.equal(baseline.sprite.current, 'idle-s', 'the paused player idles facing the camera')

  await hold('right')
  await step()
  await release('right')
  const east = await inspectPlayer()
  assert.ok(
    east.position.x > baseline.position.x + 0.5,
    `holding right must move the player east: ${baseline.position.x} -> ${east.position.x}`,
  )
  assert.equal(east.motor.facing, 'e', 'the motor must face east while walking east')
  assert.equal(east.sprite.current, 'walk-e', 'walking east must play the walk-e clip')
  assert.equal(east.sprite.flipX, false, 'east art is not mirrored')

  await hold('left')
  await step()
  await release('left')
  const west = await inspectPlayer()
  assert.ok(
    west.position.x < east.position.x - 0.2,
    `holding left must move the player back west: ${east.position.x} -> ${west.position.x}`,
  )
  assert.equal(west.motor.facing, 'w', 'the motor must face west after reversing')
  assert.equal(west.sprite.current, 'walk-e', 'west reuses the east clip via the contract fallback')
  assert.equal(west.sprite.flipX, true, 'the contract mirrors east art for west')

  await runTopdownAnalogHold({ client, project, inspectPlayer, release })

  const stopped = await call(client, 'stop_project', { project_path: project })
  assert.equal(stopped.structuredContent.stopped, true)
  await assertUrlClosed(start.structuredContent.url)
  return { topdownUrl: start.structuredContent.url }
}

/**
 * Issue #75 CA-17: an analog `hold` reaches the motor of a real generated
 * Project. Each run reloads "main" so both start from the same spawn at
 * rest; a hold at 0.5 must cover 0.4–0.6 of what the default hold covers in
 * the same 60 Simulation Steps, and the control result reports its value.
 */
async function runTopdownAnalogHold({ client, project, inspectPlayer, release }) {
  const displacement = async (value) => {
    const reloaded = await call(client, 'control_runtime', {
      project_path: project,
      operation: 'scene',
      scene: 'main',
    })
    assert.equal(reloaded.isError, undefined, `reloading main failed: ${JSON.stringify(reloaded)}`)
    const start = await inspectPlayer()
    const held = await call(client, 'control_runtime', {
      project_path: project,
      operation: 'hold',
      action: 'right',
      ...(value === undefined ? {} : { value }),
    })
    assert.equal(held.isError, undefined, `analog hold failed: ${JSON.stringify(held)}`)
    await call(client, 'control_runtime', { project_path: project, operation: 'step', frames: 60 })
    await release('right')
    const end = await inspectPlayer()
    return { distance: end.position.x - start.position.x, result: held.structuredContent }
  }

  const half = await displacement(0.5)
  const full = await displacement(undefined)
  assert.deepEqual(half.result.actionValues, { right: 0.5 }, 'the hold result must report right at 0.5')
  assert.deepEqual(full.result.actionValues, { right: 1 }, 'a value-less hold is held at 1')
  assert.ok(full.distance > 0, `the default hold must move the player east: ${full.distance}`)
  const ratio = half.distance / full.distance
  assert.ok(
    ratio >= 0.4 && ratio <= 0.6,
    `a hold at 0.5 must cover 0.4–0.6 of a full hold: ${half.distance} / ${full.distance} = ${ratio}`,
  )
}

/**
 * The isometric leg uses a generated Project and a project-owned observation
 * probe so the public Runtime Snapshot can report render position without
 * adding debug state to IsoMotor. Input remains semantic and simulation stays
 * paused with exact frame steps throughout.
 */
async function runIsometricLeg({ client, root, parent, chrome, viteBin, engineRoot }) {
  const project = path.join(parent, 'waica-isometric')
  const created = await call(client, 'create_project', {
    project_path: project,
    start: 'demo',
    archetype: 'isometric',
  })
  assert.equal(
    created.isError,
    undefined,
    `create_project(isometric) failed: ${JSON.stringify(created)}`,
  )

  const manifestPath = path.join(project, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.scripts.dev = `node ${quoteForPackageScript(viteBin)}`
  delete manifest.devDependencies
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  await rm(path.join(project, 'vite.config.ts'), { force: true })
  await materializeRuntimeDependencies(project, engineRoot)
  for (const directory of ['behaviors', 'archetype-isometric']) {
    await copyPackage(
      path.join(root, 'packages', directory),
      path.join(project, 'node_modules/@waica', directory),
    )
  }

  const probeDirectory = path.join(project, 'src/components')
  await mkdir(probeDirectory, { recursive: true })
  await writeFile(
    path.join(probeDirectory, 'render-probe.ts'),
    [
      "import { Component } from '@waica/engine'",
      'export class RenderProbe extends Component {',
      "  static componentName = 'RenderProbe'",
      '  inspectState() {',
      '    return { renderPosition: { x: this.entity.node.position.x, y: this.entity.node.position.y } }',
      '  }',
      '}',
    ].join('\n'),
  )
  const playerPrefabPath = path.join(project, 'src/characters/player.character.json')
  const playerPrefab = JSON.parse(await readFile(playerPrefabPath, 'utf8'))
  playerPrefab.components.push({ type: 'RenderProbe' })
  await writeFile(playerPrefabPath, `${JSON.stringify(playerPrefab, null, 2)}\n`)

  const start = await call(client, 'start_project', {
    project_path: project,
    browser_executable_path: chrome.executablePath,
    timeout_ms: 15_000,
  })
  assert.equal(start.isError, undefined, `isometric start_project failed: ${JSON.stringify(start)}`)
  assert.equal(start.structuredContent.mode, 'paused')
  await runIsometricAssets({ client, project, start })

  const inspectPlayer = async () => {
    const inspected = await call(client, 'inspect_runtime', {
      project_path: project,
      entity_names: ['Player'],
    })
    const player = inspected.structuredContent.snapshot.entities[0]
    assert.ok(player, 'isometric snapshot must contain Player')
    const state = (type) => player.components.find((component) => component.type === type)?.state
    return {
      position: player.transform.position,
      motor: state('IsoMotor'),
      sprite: state('AnimatedSprite'),
      render: state('RenderProbe')?.renderPosition,
    }
  }
  const hold = (action) =>
    call(client, 'control_runtime', { project_path: project, operation: 'hold', action })
  const release = (action) =>
    call(client, 'control_runtime', { project_path: project, operation: 'release', action })
  const step = (frames = 1) =>
    call(client, 'control_runtime', {
      project_path: project,
      operation: 'step',
      frames,
    })

  const baseline = await inspectPlayer()
  assert.equal(baseline.sprite.current, 'idle-s', 'the isometric player starts facing the camera')
  assert.ok(baseline.render, 'RenderProbe must expose the projected node position')

  await hold('right')
  await step(10)
  const east = await inspectPlayer()
  const logicalDx = east.position.x - baseline.position.x
  const logicalDy = east.position.y - baseline.position.y
  assert.ok(logicalDx > 0, `screen-right must increase logical x; delta=${logicalDx}`)
  assert.ok(logicalDy < 0, `screen-right must decrease logical y; delta=${logicalDy}`)
  assert.ok(
    Math.abs(logicalDx + logicalDy) < 1e-9,
    `screen-right logical deltas must be equal and opposite; dx=${logicalDx}, dy=${logicalDy}`,
  )
  assert.ok(
    east.render.x > baseline.render.x && Math.abs(east.render.y - baseline.render.y) < 1e-9,
    `screen-right must move purely right in render space: ${JSON.stringify(baseline.render)} -> ${JSON.stringify(east.render)}`,
  )
  assert.equal(east.motor.facing, 'e')
  assert.equal(east.sprite.current, 'walk-e')
  assert.equal(east.sprite.flipX, false)

  let contact
  for (let frame = 0; frame < 90; frame += 1) {
    await step()
    const current = await inspectPlayer()
    if (current.motor.vx === 0 || current.motor.vy === 0) {
      contact = current
      break
    }
  }
  assert.ok(contact, 'holding right must reach a Tilemap-derived Solid')
  assert.ok(
    Math.abs(contact.position.x - 10.55) < 0.002,
    `the player must stop flush at the water cell left face; x=${contact.position.x}`,
  )
  await release('right')

  await hold('left')
  await step(30)
  await release('left')
  const west = await inspectPlayer()
  assert.equal(west.motor.facing, 'w')
  assert.equal(west.sprite.current, 'walk-e')
  assert.equal(west.sprite.flipX, true)

  await hold('up')
  await hold('right')
  await step(15)
  await release('right')
  const northEast = await inspectPlayer()
  assert.equal(northEast.motor.facing, 'ne')
  assert.equal(northEast.sprite.current, 'walk-ne')
  assert.equal(northEast.sprite.flipX, false)

  await hold('left')
  await step(15)
  await release('left')
  await release('up')
  const northWest = await inspectPlayer()
  assert.equal(northWest.motor.facing, 'nw')
  assert.equal(northWest.sprite.current, 'walk-ne')
  assert.equal(northWest.sprite.flipX, true)

  await runIsometricCombat({ client, project, inspectPlayer, hold, release, step })
  await runIsometricPointAndClick({ client, project, inspectPlayer, step })
  await runIsometricVillager({ client, project, inspectPlayer, hold, release, step })
  await runIsometricKeepAll({ client, project })

  const shot = assertScreenshot(
    await call(client, 'capture_screenshot', { project_path: project }),
    'paused',
    { width: 640, height: 360 },
  )
  const png = pngDimensions(shot.image)
  assert.ok(png.png.byteLength > PNG_SIGNATURE.length, 'isometric screenshot must contain PNG data')

  const stopped = await call(client, 'stop_project', { project_path: project })
  assert.equal(stopped.structuredContent.stopped, true)
  await assertUrlClosed(start.structuredContent.url)
  return {
    isometricUrl: start.structuredContent.url,
    isometricPngBytes: png.png.byteLength,
  }
}

/**
 * Issue #76 (CA-10, CA-12), the boot half: Assets Ready over real MCP stdio,
 * on the demo's own art. Readiness waited for the seven images "main" uses
 * (crate, ground, hero, orc, rock, tree, villager), none failed, and a
 * screenshot taken right after is already fully textured. Neither wait
 * steps the paused Run Session.
 */
async function runIsometricAssets({ client, project, start }) {
  const booted = start.structuredContent.assets
  assert.ok(booted, 'the isometric start_project result must carry assets')
  assert.equal(booted.pending, 0, 'isometric readiness must be Assets Ready')
  assert.equal(booted.failed, 0, `no isometric texture may fail to load; assets=${JSON.stringify(booted)}`)
  assert.ok(booted.loaded >= 7, `"main" uses seven distinct images; loaded=${booted.loaded}`)

  const readyShot = assertScreenshot(
    await call(client, 'capture_screenshot', { project_path: project }),
    'paused',
    { width: 640, height: 360 },
  )
  assert.equal(readyShot.metadata.assets?.pending, 0, 'a screenshot right after readiness is fully textured')
  assert.equal(readyShot.metadata.frame, 0, 'waiting for assets before a screenshot must not step the Run Session')
}

/**
 * Issue #76 (CA-10, CA-12), the keep-all half, run once the leg has played
 * through: a scene operation waits for the incoming scene's art before
 * answering, and the cache keeps everything across the round trip — cave's
 * art is a subset of main's, and coming back to main loads nothing new.
 * Neither wait steps the paused Run Session. It runs at the end because a
 * bridge scene operation renders no frame: the render-position probe the
 * movement assertions read is only written by the next stepped frame.
 */
async function runIsometricKeepAll({ client, project }) {
  const before = (await call(client, 'inspect_runtime', { project_path: project })).structuredContent
  assert.ok(before.assets, 'inspect_runtime must carry assets')
  assert.equal(before.assets.pending, 0, 'nothing may be pending after the leg played through')
  assert.equal(before.assets.failed, 0, `no texture may have failed during the leg; assets=${JSON.stringify(before.assets)}`)
  const settled = { pending: 0, loaded: before.assets.loaded, failed: 0 }

  const toCave = await call(client, 'control_runtime', {
    project_path: project,
    operation: 'scene',
    scene: 'cave',
  })
  assert.equal(toCave.isError, undefined, `scene:'cave' failed: ${JSON.stringify(toCave)}`)
  assert.deepEqual(
    toCave.structuredContent.assets,
    settled,
    "cave's art is a subset of main's: the swap waited, and nothing new was loaded",
  )
  assert.equal(toCave.structuredContent.frame, before.frame, 'waiting after a scene operation must not step the Run Session')

  const backToMain = await call(client, 'control_runtime', {
    project_path: project,
    operation: 'scene',
    scene: 'main',
  })
  assert.equal(backToMain.isError, undefined, `scene:'main' failed: ${JSON.stringify(backToMain)}`)
  assert.deepEqual(
    backToMain.structuredContent.assets,
    settled,
    'keep-all: the return trip to main loaded nothing new',
  )
  assert.equal(backToMain.structuredContent.frame, before.frame, 'the second scene wait must not step the Run Session either')

  const after = (await call(client, 'inspect_runtime', { project_path: project })).structuredContent
  assert.deepEqual(after.assets, settled, 'inspect_runtime carries the same assets')
  assert.equal(after.frame, before.frame)
  assert.equal(after.snapshot.scene, 'main', 'the round trip ends on "main"')
}

/**
 * The combat half of the isometric leg, on the demo's own cast: a sword
 * swing plays the attack clip along the facing, a swing next to the orc
 * takes one of its two hearts, and walking into the orc costs the player a
 * heart on the HUD stat, a stun and a blink. The player is walked into
 * place by reading the snapshot: logical x runs screen south-east
 * (right+down) / north-west (left+up), logical y screen south-west
 * (left+down) / north-east (right+up).
 */
async function runIsometricCombat({ client, project, inspectPlayer, hold, release, step }) {
  const press = (action) =>
    call(client, 'control_runtime', { project_path: project, operation: 'press', action })
  const inspect = async (name, types) => {
    const inspected = await call(client, 'inspect_runtime', {
      project_path: project,
      entity_names: [name],
      ...(types ? { component_types: types } : {}),
    })
    const entity = inspected.structuredContent.snapshot.entities[0]
    assert.ok(entity, `isometric snapshot must contain ${name}`)
    const state = (type) => entity.components.find((component) => component.type === type)?.state
    return {
      position: entity.transform.position,
      state,
      stats: inspected.structuredContent.snapshot.stats,
      ui: inspected.structuredContent.snapshot.ui,
    }
  }
  const inspectOrc = () => inspect('Orc', ['Health', 'StateMachine', 'Patrol'])
  // CA-19 (issue #72): the orc's Anchored Pieces, from the ui section every
  // snapshot carries — entity-filtered ones included — sorted by piece name.
  const orcPieces = (snapshot) => {
    assert.ok(snapshot.ui, 'the isometric snapshot must carry a ui section')
    return snapshot.ui.anchored
      .filter((anchored) => anchored.entity === 'Orc')
      .map(({ piece, values, clipped }) => ({ piece, values, clipped }))
      .sort((a, b) => a.piece.localeCompare(b.piece))
  }
  const orcDamageNumbers = (snapshot) =>
    orcPieces(snapshot).filter(({ piece }) => piece === 'damage-number')
  // CA-16: the audio section is emitted unconditionally, so any inspect call
  // carries it — including the entity-filtered ones above.
  const inspectAudio = async () => {
    const inspected = await call(client, 'inspect_runtime', { project_path: project })
    const audio = inspected.structuredContent.snapshot.audio
    assert.ok(audio, 'the isometric snapshot must carry an audio section')
    return audio
  }
  // CA-13: game.time's pending work over real MCP stdio, from an unfiltered inspect.
  const inspectTime = async () => {
    const inspected = await call(client, 'inspect_runtime', { project_path: project })
    const time = inspected.structuredContent.snapshot.time
    assert.ok(time, 'the isometric snapshot must carry a time section')
    return time
  }
  const playingUris = (audio) => audio.playing.map((sound) => sound.uri)

  // (0) CA-16: the mixer is inspectable and the music bed is already live.
  // Nothing is audible — registering the Runtime Bridge suspends the
  // AudioContext — but the model still records, which is the only reason this
  // leg can assert anything about audio at all. The bed reaching `playing` at
  // all also proves the retained-pre-unlock-loop path end to end: main.ts asks
  // for it at boot, before any gesture, and the bridge registration is what
  // releases it.
  const bootAudio = await inspectAudio()
  assert.equal(typeof bootAudio.master, 'number', 'the mixer reports a master volume')
  for (const channel of ['music', 'sfx']) {
    assert.ok(bootAudio.channels[channel], `the mixer reports the ${channel} channel`)
  }
  const bed = bootAudio.playing.find((sound) => sound.uri.includes('waica-iso-town-theme'))
  assert.ok(bed, `the music bed must be live at boot; playing: ${playingUris(bootAudio).join(', ') || '(none)'}`)
  assert.equal(bed.channel, 'music', 'the bed plays on the music channel')
  assert.equal(bed.scope, 'session', 'the bed is session-scoped so a scene swap never stops it')
  const playerState = async () => {
    const player = await inspect('Player', ['Health', 'StateMachine', 'AnimatedSprite', 'IsoMotor'])
    return {
      position: player.position,
      health: player.state('Health'),
      machine: player.state('StateMachine'),
      sprite: player.state('AnimatedSprite'),
      motor: player.state('IsoMotor'),
      stats: player.stats,
    }
  }

  // (a) A swing plays the attack clip facing the way the player looks.
  await hold('right')
  await step(1)
  await release('right')
  await press('attack')
  await step(1)
  const swinging = await playerState()
  assert.equal(swinging.machine.current, 'attack', 'the attack press must enter the attack state')
  assert.equal(swinging.sprite.current, 'attack-e', 'swinging while facing east plays attack-e')
  assert.equal(swinging.sprite.flipX, false, 'east art is not mirrored')
  // CA-16: the swing's sound reaches the snapshot over real MCP stdio. The uri
  // is the resolved one the backend actually fetches, so match on the file name
  // rather than the `waica:` key the prefab authored.
  const swingAudio = await inspectAudio()
  const swingSound = swingAudio.playing.find((sound) => sound.uri.includes('waica-iso-sword-swing'))
  assert.ok(
    swingSound,
    `the swing must appear in the audio snapshot; playing: ${playingUris(swingAudio).join(', ') || '(none)'}`,
  )
  assert.equal(swingSound.channel, 'sfx', 'the swing plays on the sfx channel')
  assert.equal(swingSound.scope, 'scene', 'a combat one-shot is scene-scoped and dies with its map')
  await step(20)
  const swung = await playerState()
  assert.equal(swung.machine.current, 'idle', 'the swing hands control back after 0.3 s')
  assert.equal(swung.sprite.current, 'idle-e', 'the player idles facing east after the swing')

  // Walk to logical (10, 8.85): on the orc's rail column, just north of the
  // rail (contact starts past y ≈ 9.25), facing it (south-west, logical +y).
  const AXIS_ACTIONS = {
    x: { positive: ['right', 'down'], negative: ['left', 'up'] },
    y: { positive: ['left', 'down'], negative: ['right', 'up'] },
  }
  const approach = async (axis, target) => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let { position } = await inspectPlayer()
      const delta = target - position[axis]
      if (Math.abs(delta) < 0.15) return position
      const actions = AXIS_ACTIONS[axis][delta > 0 ? 'positive' : 'negative']
      for (const action of actions) await hold(action)
      for (let frame = 0; frame < 240; frame += 1) {
        await step(1)
        position = (await inspectPlayer()).position
        const remaining = target - position[axis]
        // The motor coasts about 0.45 units after release.
        if (Math.abs(remaining) < 0.4 || Math.sign(remaining) !== Math.sign(delta)) break
      }
      for (const action of actions) await release(action)
      await step(30)
    }
    throw new Error(`could not walk the player to logical ${axis} = ${target}`)
  }
  await approach('x', 10)
  await approach('y', 8.85)
  await hold('left')
  await hold('down')
  await step(1)
  await release('left')
  await release('down')
  await step(30)
  const posted = await playerState()
  assert.equal(posted.motor.facing, 'sw', 'the player must face the rail (screen south-west)')
  assert.equal(posted.health.current, 3, 'walking into position must not cost a heart')
  assert.ok(posted.position.y < 9.2, `the player must stay north of the rail; y=${posted.position.y}`)

  // (b) Swing when the orc walks past: one of its two hearts.
  const orcBefore = await inspectOrc()
  assert.equal(orcBefore.state('Health').current, 2, 'the orc starts with two hearts')
  let aligned = false
  for (let frame = 0; frame < 400 && !aligned; frame += 1) {
    await step(1)
    const orc = await inspectOrc()
    aligned = Math.abs(orc.position.x - posted.position.x) < 0.12
  }
  assert.ok(aligned, 'the orc must walk past the player within 400 frames')
  await press('attack')
  await step(1)
  const struckOrc = await inspectOrc()
  assert.equal(struckOrc.state('Health').current, 1, 'a swing next to the orc takes one heart')
  // CA-19: the same snapshot shows the hit over the orc — a bar for the heart
  // it has left and a number for the one it lost, both inside the viewport.
  assert.deepEqual(
    orcPieces(struckOrc),
    [
      { piece: 'damage-number', values: { amount: 1 }, clipped: false },
      { piece: 'health-bar', values: { current: 1, max: 2 }, clipped: false },
    ],
    `the hit must anchor one damage-number and one health-bar to the orc; anchored: ${JSON.stringify(struckOrc.ui?.anchored)}`,
  )
  // An Anchored Piece's CSS animations follow Game Time: in a paused Run
  // Session the damage number stays mid-flight however much wall time
  // passes, so two screenshots a second apart with no step between them
  // are the same PNG, byte for byte. Neither a screenshot nor the wait
  // steps the simulation, so every step count below still holds.
  const frozenShot = assertScreenshot(
    await call(client, 'capture_screenshot', { project_path: project }),
    'paused',
    { width: 640, height: 360 },
  )
  await new Promise((resolve) => setTimeout(resolve, 1_000))
  const laterShot = assertScreenshot(
    await call(client, 'capture_screenshot', { project_path: project }),
    'paused',
    { width: 640, height: 360 },
  )
  assert.equal(laterShot.metadata.frame, frozenShot.metadata.frame, 'taking screenshots must not step the paused Run Session')
  assert.ok(
    Buffer.from(laterShot.image, 'base64').equals(Buffer.from(frozenShot.image, 'base64')),
    'a paused Run Session must freeze the damage number: two screenshots 1 s of wall time apart must be identical',
  )
  await step(1)
  assert.equal((await inspectOrc()).state('StateMachine').current, 'hurt', 'the orc flinches')
  await step(20)

  // CA-19: the number lives 0.8 s, 48 fixed steps counted from the step that
  // landed the hit (the 1 + 20 above, then 26 + 1). Its expiry is a
  // game.time timer, so it has to be gone before (c) counts the pending ones.
  const resumedOrc = await inspectOrc()
  await step(26)
  assert.equal(
    orcDamageNumbers(await inspectOrc()).length,
    1,
    'the damage number is still over the orc 47 steps after the hit',
  )
  await step(1)
  const expiredOrc = await inspectOrc()
  assert.deepEqual(
    orcDamageNumbers(expiredOrc),
    [],
    `48 steps after the hit the damage number is gone; anchored: ${JSON.stringify(expiredOrc.ui?.anchored)}`,
  )
  // Waiting for it let the orc patrol on, and (c) and the point-and-click leg
  // depend on where it is: walking into it, and clicking its feet where no
  // prop's sprite covers them. Its rail is periodic, so let it finish the
  // lap: back where it was 21 steps after the hit, heading the same way —
  // the exact state (c) started from before the orc carried any piece.
  const lapX = resumedOrc.position.x
  const lapDirection = resumedOrc.state('Patrol').dir
  let lapped = false
  for (let frame = 0; frame < 800 && !lapped; frame += 1) {
    await step(1)
    const orc = await inspectOrc()
    lapped = Math.abs(orc.position.x - lapX) < 1e-6 && orc.state('Patrol').dir === lapDirection
  }
  assert.ok(lapped, `the orc must patrol back to x=${lapX} heading ${lapDirection} within 800 frames`)

  // (c) Walk into the orc: a heart on the HUD stat, a stun and a blink.
  const pendingBeforeWalk = (await inspectTime()).pending
  await hold('left')
  await hold('down')
  let hit
  let hitTime
  for (let frame = 0; frame < 90 && !hit; frame += 1) {
    await step(1)
    const player = await playerState()
    if (player.health.current < 3) {
      hit = player
      hitTime = await inspectTime()
    }
  }
  await release('left')
  await release('down')
  assert.ok(hit, 'walking into the orc must cost the player a heart')
  assert.equal(hit.health.current, 2)
  assert.equal(hit.stats.health, 2, 'the health stat mirrors the lost heart')
  assert.equal(hit.health.blinking, true, 'the invulnerability window blinks the player')
  // CA-13: the hit opens the window (after) and starts the blink (every),
  // two new pending entries; the blink is due before the 60-step window.
  assert.equal(hitTime.pending, pendingBeforeWalk + 2, 'the hit schedules two timers: the window (after) and the blink (every)')
  assert.equal(hitTime.nextInSteps, 6, 'the blink is due 6 steps after the hit')
  await step(1)
  const stunned = await playerState()
  assert.equal(stunned.machine.current, 'hurt', 'the hit stuns the player')
  assert.equal(stunned.health.lastDamageSource, 'Orc')
  await step(30)
  assert.equal((await playerState()).machine.current, 'idle', 'the stun ends on its own')
  const afterStunTime = await inspectTime()
  assert.equal(afterStunTime.pending, pendingBeforeWalk + 2, 'both are still pending: the window has not closed yet')
  assert.equal(afterStunTime.nextInSteps, 5, 'the next blink (every 6 steps) is due in 5 more steps')
}

/**
 * CA-11: a click through the bridge resolves through the same picking a
 * real click uses. A ground click walks the player to the clicked cell
 * (queued while paused, taking effect only once stepped — ADR-0006);
 * clicking the orc — already down to its last heart from the combat leg —
 * walks it into range and lands the strike that kills it, leaving it out
 * of the next snapshot.
 */
async function runIsometricPointAndClick({ client, project, inspectPlayer, step }) {
  const click = (x, y) =>
    call(client, 'control_runtime', { project_path: project, operation: 'click', x, y })
  const inspectOrc = async () => {
    const inspected = await call(client, 'inspect_runtime', {
      project_path: project,
      entity_names: ['Orc'],
    })
    return inspected.structuredContent.snapshot.entities[0] ?? null
  }

  // A click queues a Move Order but must not move the player before the
  // Run Session is stepped — proving the paused-queue-then-step ordering.
  const before = await inspectPlayer()
  const groundClick = await click(13, 13)
  assert.equal(groundClick.isError, undefined, `click failed: ${JSON.stringify(groundClick)}`)
  const queued = await inspectPlayer()
  assert.ok(
    Math.abs(queued.position.x - before.position.x) < 1e-6 &&
      Math.abs(queued.position.y - before.position.y) < 1e-6,
    'a click must not move the player before the next step',
  )

  let arrived
  for (let frame = 0; frame < 360; frame += 1) {
    await step(1)
    arrived = await inspectPlayer()
    if (Math.hypot(arrived.position.x - 13.5, arrived.position.y - 13.5) < 0.6) break
  }
  assert.ok(
    Math.hypot(arrived.position.x - 13.5, arrived.position.y - 13.5) < 0.6,
    `a ground click must walk the player to the clicked cell; ended at ${JSON.stringify(arrived.position)}`,
  )

  const orcBefore = await inspectOrc()
  assert.ok(orcBefore, 'the orc must still be alive before the click-to-attack leg')
  const orcClick = await click(orcBefore.transform.position.x, orcBefore.transform.position.y)
  assert.equal(orcClick.isError, undefined, `click failed: ${JSON.stringify(orcClick)}`)

  let orcGone = false
  for (let frame = 0; frame < 480 && !orcGone; frame += 1) {
    await step(1)
    orcGone = (await inspectOrc()) === null
  }
  assert.ok(orcGone, 'clicking the orc must walk into range, strike and kill it')
}

/**
 * CA-19 (issue #72): the villager's Anchored Pieces over real MCP stdio.
 * Walking the player into the villager's radius puts a prompt naming the
 * first key bound to interact over the villager; an interact press swaps it
 * for a speech bubble with the villager's line. Runs after the orc is dead,
 * so nothing upstream moves. The walk goes around the villager's Solid:
 * across to a clear column first, then north of the villager, then over.
 * Then (issue #201) two more presses walk its Dialogue to the last line,
 * and the next one closes the bubble and brings the prompt back.
 *
 * Set WAICA_E2E_SCREENSHOT_DIR to a directory to also save the screenshot
 * taken with the bubble open as villager-bubble.png there (PR evidence);
 * without it the leg writes nothing.
 */
async function runIsometricVillager({ client, project, inspectPlayer, hold, release, step }) {
  const inspectVillager = async () => {
    const inspected = await call(client, 'inspect_runtime', {
      project_path: project,
      entity_names: ['Villager'],
    })
    const { entities, ui } = inspected.structuredContent.snapshot
    assert.ok(entities[0], 'isometric snapshot must contain Villager')
    assert.ok(ui, 'the isometric snapshot must carry a ui section')
    return { position: entities[0].transform.position, ui }
  }
  const anchoredAs = (ui, piece) =>
    ui.anchored
      .filter((anchored) => anchored.piece === piece)
      .map(({ entity, values }) => ({ entity, values }))

  // Same "walk one axis at a time until close, retrying" recipe as
  // runIsometricCombat's approach(): logical x runs screen south-east
  // (right+down) / north-west (left+up), logical y screen south-west
  // (left+down) / north-east (right+up).
  const AXIS_ACTIONS = {
    x: { positive: ['right', 'down'], negative: ['left', 'up'] },
    y: { positive: ['left', 'down'], negative: ['right', 'up'] },
  }
  const approach = async (axis, target) => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let { position } = await inspectPlayer()
      const delta = target - position[axis]
      if (Math.abs(delta) < 0.15) return position
      const actions = AXIS_ACTIONS[axis][delta > 0 ? 'positive' : 'negative']
      for (const action of actions) await hold(action)
      for (let frame = 0; frame < 240; frame += 1) {
        await step(1)
        position = (await inspectPlayer()).position
        const remaining = target - position[axis]
        // The motor coasts about 0.45 units after release.
        if (Math.abs(remaining) < 0.4 || Math.sign(remaining) !== Math.sign(delta)) break
      }
      for (const action of actions) await release(action)
      await step(30)
    }
    throw new Error(`could not walk the player to logical ${axis} = ${target}`)
  }

  const villager = (await inspectVillager()).position
  await approach('x', villager.x + 3)
  await approach('y', villager.y - 1.2)
  await approach('x', villager.x)
  const near = await inspectPlayer()
  const distance = Math.hypot(near.position.x - villager.x, near.position.y - villager.y)
  assert.ok(distance <= 1.5, `the player must stand within the villager's 1.5 radius; distance=${distance}`)

  const prompted = (await inspectVillager()).ui
  assert.deepEqual(
    anchoredAs(prompted, 'interact-prompt'),
    [{ entity: 'Villager', values: { key: 'E' } }],
    `in range, the villager must carry one interact prompt naming E; anchored: ${JSON.stringify(prompted.anchored)}`,
  )

  const pressed = await call(client, 'control_runtime', {
    project_path: project,
    operation: 'press',
    action: 'interact',
  })
  assert.equal(pressed.isError, undefined, `interact press failed: ${JSON.stringify(pressed)}`)
  await step(1)
  const talking = (await inspectVillager()).ui
  const bubbles = anchoredAs(talking, 'npc-bubble')
  assert.equal(bubbles.length, 1, `interacting must open one speech bubble; anchored: ${JSON.stringify(talking.anchored)}`)
  assert.equal(bubbles[0].entity, 'Villager', 'the bubble is anchored to the villager')
  assert.equal(
    bubbles[0].values.line,
    'The water sparkles, but it blocks the trail.',
    'the bubble carries the villager\'s line',
  )
  assert.deepEqual(anchoredAs(talking, 'interact-prompt'), [], 'the bubble takes the prompt\'s place')

  const shot = assertScreenshot(
    await call(client, 'capture_screenshot', { project_path: project }),
    'paused',
    { width: 640, height: 360 },
  )
  const screenshotDirectory = process.env.WAICA_E2E_SCREENSHOT_DIR
  if (screenshotDirectory) {
    await mkdir(screenshotDirectory, { recursive: true })
    await writeFile(
      path.join(screenshotDirectory, 'villager-bubble.png'),
      Buffer.from(shot.image, 'base64'),
    )
  }

  await assertVillagerConversation({ client, project, step, inspectVillager, anchoredAs })
}

/**
 * Issue #201: with its first line showing, the isometric villager's
 * Dialogue goes on one line per interact press, and the press after its
 * last line closes the bubble and brings the prompt back.
 */
async function assertVillagerConversation({ client, project, step, inspectVillager, anchoredAs }) {
  const pressInteract = async () => {
    const result = await call(client, 'control_runtime', { project_path: project, operation: 'press', action: 'interact' })
    assert.equal(result.isError, undefined, `interact press failed: ${JSON.stringify(result)}`)
    await step(1)
    return (await inspectVillager()).ui
  }
  for (const line of ['They say the door in the far corner leads down into a cave.', 'Mind the orc on your way.']) {
    const next = await pressInteract()
    assert.deepEqual(
      anchoredAs(next, 'npc-bubble'),
      [{ entity: 'Villager', values: { line } }],
      `the next press must show the villager's next line; anchored: ${JSON.stringify(next.anchored)}`,
    )
  }
  const closed = await pressInteract()
  assert.deepEqual(anchoredAs(closed, 'npc-bubble'), [], 'the press after the last line closes the bubble')
  assert.deepEqual(
    anchoredAs(closed, 'interact-prompt'),
    [{ entity: 'Villager', values: { key: 'E' } }],
    'the prompt comes back once the conversation is over',
  )
}

/** Creates a demo Project of `archetype` wired to the checkout's packages, ready for start_project. */
async function makeDemoProject({ client, root, parent, viteBin, engineRoot, archetype, name }) {
  const project = path.join(parent, name)
  const created = await call(client, 'create_project', { project_path: project, start: 'demo', archetype })
  assert.equal(created.isError, undefined, `create_project(${archetype}) failed: ${JSON.stringify(created)}`)
  const manifestPath = path.join(project, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.scripts.dev = `node ${quoteForPackageScript(viteBin)}`
  delete manifest.devDependencies
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  await rm(path.join(project, 'vite.config.ts'), { force: true })
  await materializeRuntimeDependencies(project, engineRoot)
  for (const directory of ['behaviors', `archetype-${archetype}`]) {
    await copyPackage(path.join(root, 'packages', directory), path.join(project, 'node_modules/@waica', directory))
  }
  return project
}

/** Starts the Project paused, steps it `frames` Simulation Steps, screenshots it and stops it. */
async function frameScreenshot({ client, project, chrome, frames }) {
  const start = await call(client, 'start_project', {
    project_path: project,
    browser_executable_path: chrome.executablePath,
    timeout_ms: 15_000,
  })
  assert.equal(start.isError, undefined, `start_project failed: ${JSON.stringify(start)}`)
  assert.equal(start.structuredContent.assets?.failed, 0, 'no demo texture may fail to load')
  await call(client, 'control_runtime', { project_path: project, operation: 'step', frames })
  const shot = assertScreenshot(await call(client, 'capture_screenshot', { project_path: project }), 'paused', {
    width: 640,
    height: 360,
  })
  const stopped = await call(client, 'stop_project', { project_path: project })
  assert.equal(stopped.structuredContent.stopped, true)
  await assertUrlClosed(start.structuredContent.url)
  return shot
}

/**
 * Issue #77 (CA-3): Sprite Batches draw the same picture as one mesh per
 * sprite. Each archetype's demo "main" (topdown with y-sort, isometric with
 * y-sort and projection) is captured at the same frame with batching on (the
 * default) and with `render.batch: false`, and the two decoded screenshots
 * must match pixel for pixel — no tolerance.
 */
async function runBatchParityLeg({ client, root, parent, chrome, viteBin, engineRoot, playwright, label }) {
  const inspector = await openPngInspector(playwright, chrome.executablePath)
  try {
    return await compareBatchParity({ client, root, parent, chrome, viteBin, engineRoot, inspector, label })
  } finally {
    await inspector.close()
  }
}

/** Writes a screenshot under WAICA_E2E_SCREENSHOT_DIR, when set: evidence only, never compared here. */
async function keepScreenshot(name, image) {
  const directory = process.env.WAICA_E2E_SCREENSHOT_DIR
  if (!directory) return
  await mkdir(directory, { recursive: true })
  await writeFile(path.join(directory, name), Buffer.from(image, 'base64'))
}

async function compareBatchParity({ client, root, parent, chrome, viteBin, engineRoot, inspector, label }) {
  const differing = {}
  for (const archetype of ['platformer', 'topdown', 'isometric']) {
    const project = await makeDemoProject({
      client, root, parent, viteBin, engineRoot, archetype, name: `waica-batch-${archetype}`,
    })
    const batched = await frameScreenshot({ client, project, chrome, frames: 13 })
    await keepScreenshot(`${label}-${archetype}-main-f13.png`, batched.image)
    const scenePath = path.join(project, 'src/scenes/main.scene.json')
    const scene = JSON.parse(await readFile(scenePath, 'utf8'))
    scene.render = { ...scene.render, batch: false }
    await writeFile(scenePath, `${JSON.stringify(scene, null, 2)}\n`)
    const unbatched = await frameScreenshot({ client, project, chrome, frames: 13 })
    await keepScreenshot(`${label}-${archetype}-main-f13-unbatched.png`, unbatched.image)
    const compared = await inspector.compare(batched.image, unbatched.image)
    assert.ok(compared.varied, `${archetype}: the batched screenshot must show a scene, not one flat color`)
    assert.equal(
      compared.differing,
      0,
      `${archetype}: batched and unbatched screenshots must be pixel-identical; ${JSON.stringify(compared)}`,
    )
    differing[archetype] = compared.differing
  }
  return { batchParityDifferingPixels: differing }
}

/**
 * CA-17/CA-18: a new leg beside runIsometricLeg, not folded into it, so a
 * scene-swap failure is diagnosable on its own — its own generated Project,
 * its own Run Session. Walks the player onto a crate (setting the "points"
 * stat through real gameplay, not a synthetic poke) then to the Door,
 * crossing into "cave": the scene name changes, the outgoing map's own
 * entities are gone, and the stat set before crossing survives. A second
 * pass reaches "main" directly through control_runtime operation:'scene'
 * (CA-15), and a third confirms an unknown scene name fails structurally,
 * naming the available scenes, leaving the live scene untouched.
 */
async function runSceneSwapLeg({ client, root, parent, chrome, viteBin, engineRoot }) {
  const project = await makeDemoProject({
    client, root, parent, viteBin, engineRoot, archetype: 'isometric', name: 'waica-scene-swap',
  })

  const start = await call(client, 'start_project', {
    project_path: project,
    browser_executable_path: chrome.executablePath,
    timeout_ms: 15_000,
  })
  assert.equal(start.isError, undefined, `scene-swap start_project failed: ${JSON.stringify(start)}`)
  assert.equal(start.structuredContent.mode, 'paused')
  assert.equal(start.structuredContent.assets?.pending, 0, 'scene-swap readiness must be Assets Ready')

  const inspectPlayer = async () => {
    const inspected = await call(client, 'inspect_runtime', {
      project_path: project,
      entity_names: ['Player'],
    })
    const player = inspected.structuredContent.snapshot.entities[0]
    assert.ok(player, 'scene-swap snapshot must contain Player')
    return { position: player.transform.position }
  }
  const inspectScene = async () => {
    const inspected = await call(client, 'inspect_runtime', { project_path: project })
    return inspected.structuredContent.snapshot
  }
  const hold = (action) =>
    call(client, 'control_runtime', { project_path: project, operation: 'hold', action })
  const release = (action) =>
    call(client, 'control_runtime', { project_path: project, operation: 'release', action })
  const step = (frames = 1) =>
    call(client, 'control_runtime', { project_path: project, operation: 'step', frames })

  // Same "walk one axis at a time until close, retrying" recipe as
  // runIsometricCombat's approach(): logical x runs screen south-east
  // (right+down) / north-west (left+up), logical y screen south-west
  // (left+down) / north-east (right+up).
  const AXIS_ACTIONS = {
    x: { positive: ['right', 'down'], negative: ['left', 'up'] },
    y: { positive: ['left', 'down'], negative: ['right', 'up'] },
  }
  const approach = async (axis, target) => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let { position } = await inspectPlayer()
      const delta = target - position[axis]
      if (Math.abs(delta) < 0.15) return position
      const actions = AXIS_ACTIONS[axis][delta > 0 ? 'positive' : 'negative']
      for (const action of actions) await hold(action)
      for (let frame = 0; frame < 240; frame += 1) {
        await step(1)
        position = (await inspectPlayer()).position
        const remaining = target - position[axis]
        // The motor coasts about 0.45 units after release.
        if (Math.abs(remaining) < 0.4 || Math.sign(remaining) !== Math.sign(delta)) break
      }
      for (const action of actions) await release(action)
      await step(30)
    }
    throw new Error(`could not walk the player to logical ${axis} = ${target}`)
  }

  const baseline = await inspectScene()
  assert.equal(baseline.scene, 'main', 'the demo must boot on "main"')
  assert.equal(baseline.stats.points, 0, 'points must start at 0')

  // Walk onto Crate-1 (5, 6): collecting it sets "points" through real
  // gameplay — the value this leg later confirms survives the swap.
  await approach('x', 5)
  await approach('y', 6)
  await step(5)
  const withPoints = await inspectScene()
  assert.equal(withPoints.stats.points, 1, 'walking onto the crate must collect it')

  // Walk to the Door (2, 2) and cross it. Only the x approach can safely
  // run to full convergence: once x is close, walking y the rest of the
  // way toward 2 overlaps the Door itself, and the crossing (deferred to
  // the next frame — CA-7) replaces the live Player mid-walk, so the last
  // leg watches for the scene to change instead of expecting an
  // uninterrupted numeric convergence.
  await approach('x', 2)
  await hold('right')
  await hold('up')
  let crossed = false
  for (let frame = 0; frame < 240 && !crossed; frame += 1) {
    await step(1)
    crossed = (await inspectScene()).scene !== 'main'
  }
  await release('right')
  await release('up')
  assert.ok(crossed, 'walking toward the Door must cross into another scene within 240 frames')
  const inCave = await inspectScene()
  assert.equal(inCave.scene, 'cave', 'crossing the Door must load "cave"')
  const caveNames = inCave.entities.map((entity) => entity.name)
  assert.ok(!caveNames.includes('Orc'), 'the outgoing map\'s own entities (Orc) must be gone')
  assert.ok(!caveNames.includes('Villager'), 'the outgoing map\'s own entities (Villager) must be gone')
  assert.ok(caveNames.includes('Player'), 'the incoming scene must author its own Player')
  assert.equal(inCave.stats.points, 1, 'a stat set before crossing must survive the swap')

  // A second pass: control_runtime operation:'scene' reaches "main" directly.
  const jumped = await call(client, 'control_runtime', {
    project_path: project,
    operation: 'scene',
    scene: 'main',
  })
  assert.equal(jumped.isError, undefined, `scene operation failed: ${JSON.stringify(jumped)}`)
  const backOnMain = await inspectScene()
  assert.equal(backOnMain.scene, 'main', 'operation:"scene" must reach "main" directly')
  assert.ok(
    backOnMain.entities.some((entity) => entity.name === 'Orc'),
    'reloading "main" must bring its own cast back',
  )

  // The negative case: an unknown scene name fails structurally, naming the
  // available scenes, and leaves the live scene untouched.
  const unknown = await call(client, 'control_runtime', {
    project_path: project,
    operation: 'scene',
    scene: 'crypt',
  })
  assert.equal(unknown.isError, true, 'an unknown scene name must fail')
  const unknownError = unknown.structuredContent.error
  assert.equal(unknownError.code, 'runtime-operation-failed')
  assert.deepEqual(
    [...(unknownError.diagnostics?.availableScenes ?? [])].sort(),
    ['cave', 'dungeon', 'main'],
    'the error must name the available scenes',
  )
  const stillOnMain = await inspectScene()
  assert.equal(stillOnMain.scene, 'main', 'an unknown scene name must leave the live scene untouched')

  const stopped = await call(client, 'stop_project', { project_path: project })
  assert.equal(stopped.structuredContent.stopped, true)
  await assertUrlClosed(start.structuredContent.url)
  return { sceneSwapUrl: start.structuredContent.url }
}

/**
 * Issue #74 CA-18: its own generated isometric Project whose Door prefab
 * sets `fadeSeconds: 0.25` (and a magenta `fadeColor`, so a uniformly
 * covered screenshot cannot be mistaken for letterbox black or an unlit
 * canvas). A paused Run Session walks the player into the Door: while the
 * scene is still "main" `camera.fade.opacity` rises step by step; at full
 * opacity a screenshot is uniformly the fade color; then the scene is
 * "cave", and 15 steps later the Fade has cleared to 0.
 */
async function runSceneFadeLeg({ client, root, parent, chrome, viteBin, engineRoot, playwright }) {
  const project = path.join(parent, 'waica-scene-fade')
  const created = await call(client, 'create_project', {
    project_path: project,
    start: 'demo',
    archetype: 'isometric',
  })
  assert.equal(created.isError, undefined, `create_project(scene-fade) failed: ${JSON.stringify(created)}`)

  const manifestPath = path.join(project, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.scripts.dev = `node ${quoteForPackageScript(viteBin)}`
  delete manifest.devDependencies
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  await rm(path.join(project, 'vite.config.ts'), { force: true })
  await materializeRuntimeDependencies(project, engineRoot)
  for (const directory of ['behaviors', 'archetype-isometric']) {
    await copyPackage(
      path.join(root, 'packages', directory),
      path.join(project, 'node_modules/@waica', directory),
    )
  }
  const doorPath = path.join(project, 'src/objects/door.object.json')
  const door = JSON.parse(await readFile(doorPath, 'utf8'))
  const transition = door.components.find((component) => component.type === 'SceneTransition')
  assert.ok(transition, 'the generated Door prefab must carry a SceneTransition')
  transition.props = { ...transition.props, fadeSeconds: 0.25, fadeColor: '#ff00ff' }
  await writeFile(doorPath, `${JSON.stringify(door, null, 2)}\n`)

  const start = await call(client, 'start_project', {
    project_path: project,
    browser_executable_path: chrome.executablePath,
    timeout_ms: 15_000,
  })
  assert.equal(start.isError, undefined, `scene-fade start_project failed: ${JSON.stringify(start)}`)
  assert.equal(start.structuredContent.mode, 'paused')

  const inspect = async (names) => {
    const inspected = await call(client, 'inspect_runtime', {
      project_path: project,
      ...(names ? { entity_names: names } : {}),
    })
    return inspected.structuredContent.snapshot
  }
  const inspectPlayer = async () => {
    const player = (await inspect(['Player'])).entities[0]
    assert.ok(player, 'scene-fade snapshot must contain Player')
    return { position: player.transform.position }
  }
  const hold = (action) =>
    call(client, 'control_runtime', { project_path: project, operation: 'hold', action })
  const release = (action) =>
    call(client, 'control_runtime', { project_path: project, operation: 'release', action })
  const step = (frames = 1) =>
    call(client, 'control_runtime', { project_path: project, operation: 'step', frames })

  const baseline = await inspect(['Player'])
  assert.equal(baseline.scene, 'main', 'the demo must boot on "main"')
  assert.deepEqual(
    baseline.camera,
    { shake: { x: 0, y: 0 }, fade: { color: '#000000', opacity: 0 }, flash: { color: '#ffffff', opacity: 0 } },
    'a fresh Run Session reports no Camera Effect',
  )

  // Same one-axis walk as runSceneSwapLeg, then into the Door at (2, 2).
  const AXIS_ACTIONS = {
    x: { positive: ['right', 'down'], negative: ['left', 'up'] },
    y: { positive: ['left', 'down'], negative: ['right', 'up'] },
  }
  const approach = async (axis, target) => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let { position } = await inspectPlayer()
      const delta = target - position[axis]
      if (Math.abs(delta) < 0.15) return position
      const actions = AXIS_ACTIONS[axis][delta > 0 ? 'positive' : 'negative']
      for (const action of actions) await hold(action)
      for (let frame = 0; frame < 240; frame += 1) {
        await step(1)
        position = (await inspectPlayer()).position
        const remaining = target - position[axis]
        if (Math.abs(remaining) < 0.4 || Math.sign(remaining) !== Math.sign(delta)) break
      }
      for (const action of actions) await release(action)
      await step(30)
    }
    throw new Error(`could not walk the player to logical ${axis} = ${target}`)
  }
  await approach('x', 2)
  await hold('right')
  await hold('up')
  let fading = null
  for (let frame = 0; frame < 240 && !fading; frame += 1) {
    await step(1)
    const snapshot = await inspect(['Player'])
    assert.equal(snapshot.scene, 'main', 'the Door must fade before it swaps, never cut')
    if (snapshot.camera.fade.opacity > 0) fading = snapshot
  }
  await release('right')
  await release('up')
  assert.ok(fading, 'walking into the Door must start a Fade within 240 frames')
  assert.equal(fading.camera.fade.color, '#ff00ff', 'the Fade takes the Door\'s fadeColor')

  // The outgoing fade: still "main", opacity rising every step until 1.
  const rising = [fading.camera.fade.opacity]
  let covered = null
  for (let frame = 0; frame < 20 && !covered; frame += 1) {
    await step(1)
    const snapshot = await inspect(['Player'])
    assert.equal(snapshot.scene, 'main', `the swap must wait for full opacity; opacities so far ${rising.join(',')}`)
    const { opacity } = snapshot.camera.fade
    assert.ok(opacity > rising.at(-1), `the outgoing Fade must rise every step; ${opacity} after ${rising.join(',')}`)
    rising.push(opacity)
    if (opacity === 1) covered = snapshot
  }
  assert.ok(covered, `the Fade must reach opacity 1 on "main"; opacities ${rising.join(',')}`)
  assert.ok(rising.length >= 14, `a 0.25 s fade spans about 15 steps; saw ${rising.length}`)

  const shot = assertScreenshot(
    await call(client, 'capture_screenshot', { project_path: project }),
    'paused',
    { width: 640, height: 360 },
  )
  const range = await pixelRange(playwright, chrome.executablePath, shot.image)
  const target = [255, 0, 255, 255]
  for (let channel = 0; channel < 4; channel += 1) {
    assert.ok(
      Math.abs(range.min[channel] - target[channel]) <= 8 && Math.abs(range.max[channel] - target[channel]) <= 8,
      `a fully faded screenshot must be uniformly #ff00ff; channel ${channel} spans ${range.min[channel]}..${range.max[channel]}`,
    )
  }

  let inCave = null
  for (let frame = 0; frame < 5 && !inCave; frame += 1) {
    await step(1)
    const snapshot = await inspect()
    if (snapshot.scene === 'cave') inCave = snapshot
  }
  assert.ok(inCave, 'the Door must load "cave" right after the view is covered')
  assert.ok(inCave.camera.fade.opacity < 1, 'the incoming Fade starts clearing in "cave"')
  await step(15)
  const cleared = await inspect(['Player'])
  assert.equal(cleared.scene, 'cave')
  assert.equal(cleared.camera.fade.opacity, 0, '15 steps after the swap the Fade has cleared')

  const stopped = await call(client, 'stop_project', { project_path: project })
  assert.equal(stopped.structuredContent.stopped, true)
  await assertUrlClosed(start.structuredContent.url)
  return { sceneFadeUrl: start.structuredContent.url, sceneFadeSteps: rising.length }
}

async function runNegativeReadiness({ client, fixture, chrome }) {
  const result = await call(client, 'start_project', {
    project_path: fixture.project,
    browser_executable_path: chrome.executablePath,
    timeout_ms: 1_000,
  }, 30_000)
  assert.equal(result.isError, true, 'HTTP 200 without Game.start() must fail readiness')
  const body = jsonText(result).error
  assert.ok(['page', 'bridge'].includes(body.stage), `unexpected readiness stage: ${body.stage}`)
  const output = `${body.diagnostics?.stdout ?? ''}\n${body.diagnostics?.stderr ?? ''}`
  const match = output.match(/http:\/\/127\.0\.0\.1:\d+\//)
  if (match) await assertUrlClosed(match[0])
}

/**
 * Every sub-leg runRuntimeE2e can run, named after its `include<Name>` option,
 * in the order it runs them. Reload and Alias run inside the happy path.
 * `includeShadows` and `includeEditorShadows` are not sub-legs but the shadow
 * policy inside them (runtime-e2e-policy.mjs). runtime-e2e-groups.test.ts
 * holds this list to runRuntimeE2e's parameters and to the CI groups.
 */
export const RUNTIME_E2E_SUB_LEGS = Object.freeze([
  'HappyPath', 'Reload', 'Alias', 'Projection', 'Topdown', 'Isometric', 'SceneSwap', 'SceneFade', 'BatchParity',
  'Lighting', 'PixelPerfect', 'AssetPrepare', 'PlatformerSlopes', 'ThirdPerson', 'ThirdPersonCombat', 'ThirdPersonRespawn',
  'ThirdPersonEnvironment', 'ShadowLeg', 'Editor3d', 'EditorFallback', 'ThirdPartyArchetype', 'WebExport', 'Negative', 'SignalShutdown',
])

export async function runRuntimeE2e({
  root,
  cliPath,
  engineRoot,
  label = 'checkout',
  includeHappyPath = true,
  includeNegative = true,
  includeReload = true,
  includeAlias = true,
  includeTopdown = true,
  includeIsometric = true,
  includeProjection = true,
  includeSceneSwap = true,
  includeSceneFade = true,
  includeBatchParity = true,
  includeLighting = true,
  includePixelPerfect = true,
  includeAssetPrepare = true,
  includePlatformerSlopes = true,
  includeThirdPerson = true,
  includeThirdPersonCombat = includeThirdPerson,
  includeThirdPersonRespawn = includeThirdPerson,
  includeThirdPersonEnvironment = includeThirdPerson,
  includeShadows = includeThirdPerson,
  includeShadowLeg = includeShadows,
  includeEditor3d = true,
  includeEditorShadows = includeEditor3d,
  includeEditorFallback = true,
  includeThirdPartyArchetype = true,
  includeWebExport = true,
  includeSignalShutdown = true,
  renderLeg,
}) {
  if (process.platform === 'win32') {
    throw new Error('The browser e2e gate requires its supported macOS/Linux host, not Windows.')
  }
  const startedAt = Date.now()
  const chrome = await discoverChrome()
  const requireFromMcp = createRequire(path.join(root, 'packages/mcp/package.json'))
  const { Client } = requireFromMcp('@modelcontextprotocol/sdk/client/index.js')
  const { StdioClientTransport, getDefaultEnvironment } = requireFromMcp('@modelcontextprotocol/sdk/client/stdio.js')
  const playwright = requireFromMcp('playwright-core')
  const requireFromEditor = createRequire(path.join(root, 'packages/editor/package.json'))
  const viteRoot = await findPackageRoot(requireFromEditor.resolve('vite'), 'vite')
  const viteBin = path.join(viteRoot, 'bin/vite.js')
  // Issue #304: a `--gpu` leg on a software renderer, or whose frames never reach a capture, fails here.
  const gpuRenderer = renderLeg?.gpu ? await assertHostGpu({ playwright, executablePath: chrome.executablePath, renderLeg }) : undefined
  const temporaryParent = await mkdtemp(path.join(tmpdir(), `waica-${label}-e2e-`))
  const happy = await makeFixture({ parent: temporaryParent, engineRoot, viteBin })
  const projection = includeProjection
    ? await makeFixture({ parent: temporaryParent, engineRoot, viteBin, projection: true })
    : undefined
  const negative = includeNegative
    ? await makeFixture({ parent: temporaryParent, engineRoot, viteBin, negative: true })
    : undefined
  const client = new Client({ name: `waica-${label}-runtime-e2e`, version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cliPath, 'mcp'],
    cwd: root,
    stderr: 'pipe',
    env: { ...getDefaultEnvironment(), ...legEnvironment(renderLeg) },
  })
  if (renderLeg) legBackends.set(client, renderLeg.backend)
  let stderr = ''
  let connected = false
  transport.stderr?.on('data', (chunk) => {
    stderr += chunk.toString()
  })
  try {
    await client.connect(transport, { timeout: 15_000 })
    connected = true
    const happyResult = includeHappyPath
      ? await runHappyPath({
          client,
          project: happy.project,
          chrome,
          playwright,
          includeReload,
          includeAlias,
        })
      : {}
    const projectionResult = projection
      ? await runProjectionLeg({ client, project: projection.project, chrome })
      : {}
    const topdownResult = includeTopdown
      ? await runTopdownLeg({
          client,
          root,
          parent: temporaryParent,
          chrome,
          viteBin,
          engineRoot,
        })
      : {}
    const isometricResult = includeIsometric
      ? await runIsometricLeg({
          client,
          root,
          parent: temporaryParent,
          chrome,
          viteBin,
          engineRoot,
        })
      : {}
    const sceneSwapResult = includeSceneSwap
      ? await runSceneSwapLeg({
          client,
          root,
          parent: temporaryParent,
          chrome,
          viteBin,
          engineRoot,
        })
      : {}
    const sceneFadeResult = includeSceneFade
      ? await runSceneFadeLeg({
          client,
          root,
          parent: temporaryParent,
          chrome,
          viteBin,
          engineRoot,
          playwright,
        })
      : {}
    const batchParityResult = includeBatchParity
      ? await runBatchParityLeg({
          client,
          root,
          parent: temporaryParent,
          chrome,
          viteBin,
          engineRoot,
          playwright,
          label,
        })
      : {}
    const lightingResult = includeLighting
      ? await runLightingLeg({
          client,
          root,
          parent: temporaryParent,
          chrome,
          viteBin,
          engineRoot,
          playwright,
          label,
          helpers: { call, assertScreenshot, assertUrlClosed, keepScreenshot, makeDemoProject, openPngInspector },
        })
      : {}
    // The platformer demo, pixel-perfect under a fixed resolution (issue #287, ADR 0040).
    const pixelPerfectResult = includePixelPerfect
      ? await runPixelPerfectLeg({
          client,
          root,
          parent: temporaryParent,
          chrome,
          viteBin,
          engineRoot,
          playwright,
          label,
          helpers: { call, assertScreenshot, assertUrlClosed, keepScreenshot, makeDemoProject, openPngInspector },
        })
      : {}
    // A sheet readied by game.assets.prepare() first shows with no upload and no compile; WebGL2 only (issue #409).
    const assetPrepareResult = includeAssetPrepare
      ? await runAssetPrepareLeg({
          parent: temporaryParent, chrome, viteBin, engineRoot, playwright, renderLeg,
          helpers: { materializeRuntimeDependencies },
        })
      : {}
    // The platformer demo's ramp, a one-way Tilemap shelf and a steep slope (issue #342, ADR 0059).
    const platformerSlopesResult = includePlatformerSlopes
      ? await runPlatformerSlopesLeg({
          client,
          root,
          parent: temporaryParent,
          chrome,
          viteBin,
          engineRoot,
          helpers: { call, assertUrlClosed, makeDemoProject },
        })
      : {}
    // The third-person demo (issue #181 CA-35, CA-36): the 3D invariants of the former smoke leg, then the demo played.
    // Its fight and respawn can run apart from the rest (CI's parallel groups).
    const thirdPersonParts = [includeThirdPerson && 'look', includeThirdPersonCombat && 'combat', includeThirdPersonRespawn && 'respawn'].filter(Boolean)
    const thirdPersonResult = thirdPersonParts.length > 0
      ? await runThirdPersonLeg({
          client,
          root,
          parent: temporaryParent,
          chrome,
          viteBin,
          engineRoot,
          playwright,
          label,
          helpers: { call, assertScreenshot, assertUrlClosed, keepScreenshot, makeDemoProject, openPngInspector },
          includeShadows,
          renderLeg,
          parts: thirdPersonParts,
        })
      : {}
    // The Environment Light on a metal sphere, and on materials it must not change (issue #447).
    const thirdPersonEnvironmentResult = includeThirdPersonEnvironment
      ? await runThirdPersonEnvironmentLeg({
          client, root, parent: temporaryParent, chrome, viteBin, engineRoot, playwright, label,
          helpers: { call, assertScreenshot, assertUrlClosed, keepScreenshot, makeDemoProject, openPngInspector },
        })
      : {}
    const shadowResult = includeShadowLeg
      ? await runShadowLeg({
          client, root, parent: temporaryParent, chrome, viteBin, engineRoot, playwright, label,
          helpers: { call, assertScreenshot, assertUrlClosed, keepScreenshot, makeDemoProject, openPngInspector },
          renderBackend: renderLeg?.backend,
        })
      : {}
    // The editor's 3D edit view, driven in its dev server with the real mouse (issue #173 CA-23).
    const editor3dResult = includeEditor3d
      ? await runEditor3dLeg({ root, viteBin, chrome, playwright, label, helpers: { keepScreenshot, openPngInspector }, renderLeg, includeShadows: includeEditorShadows, mcp: { call, client, parent: temporaryParent } })
      : {}
    // The editor on a browser without the File System Access API, editing the folder `waica <dir>` serves (issue #305).
    const editorFallbackResult = includeEditorFallback
      ? await runEditorFallbackLeg({ cliPath, chrome, playwright, renderLeg, parent: temporaryParent })
      : {}
    // An archetype package waica does not ship: created, validated and run through the MCP, then opened in the editor (issue #303).
    const thirdPartyResult = includeThirdPartyArchetype
      ? await runThirdPartyArchetypeLeg({
          root, cliPath, chrome, playwright, renderLeg, viteBin, engineRoot,
          helpers: { call, assertScreenshot, copyPackage, materializeRuntimeDependencies },
          mcp: { client, parent: temporaryParent },
        })
      : {}
    // The Project exported with `waica export web`, served from a folder inside a cross-origin iframe (issue #306).
    const webExportResult = includeWebExport
      ? await runWebExportLeg({ root, cliPath, chrome, playwright, renderLeg, helpers: { copyPackage, materializeRuntimeDependencies }, mcp: { call, client, parent: temporaryParent } })
      : {}
    if (negative) await runNegativeReadiness({ client, fixture: negative, chrome })
    let signalShutdownResult = {}
    if (includeSignalShutdown) {
      // Frees the happy fixture for a second, signalled server process.
      await call(client, 'stop_project', { project_path: happy.project }, 10_000)
      signalShutdownResult = await runSignalShutdownLeg({ root, cliPath, project: happy.project, chrome, renderLeg })
    }
    const result = {
      label,
      ...(renderLeg ? { renderBackend: renderLeg.backend, chromeArgs: renderLeg.chromeArgs } : {}),
      ...(gpuRenderer ? { gpuRenderer, vulkanDriver: renderLeg.env } : {}),
      chromeExecutable: chrome.executablePath,
      chromeVersion: chrome.version,
      durationMs: Date.now() - startedAt,
      ...happyResult,
      ...projectionResult,
      ...topdownResult,
      ...isometricResult,
      ...sceneSwapResult,
      ...sceneFadeResult,
      ...batchParityResult,
      ...lightingResult,
      ...pixelPerfectResult,
      ...assetPrepareResult,
      ...platformerSlopesResult,
      ...thirdPersonResult,
      ...thirdPersonEnvironmentResult,
      ...shadowResult,
      ...editor3dResult,
      ...editorFallbackResult,
      ...thirdPartyResult,
      ...webExportResult,
      ...signalShutdownResult,
    }
    console.log(`waica runtime e2e (${label}): ${JSON.stringify(result)}`)
    return result
  } catch (error) {
    throw new Error(`${error.message}\nMCP stderr:\n${stderr}`, { cause: error })
  } finally {
    if (connected) {
      for (const fixture of [happy, projection, negative].filter(Boolean)) {
        await call(
          client,
          'stop_project',
          { project_path: fixture.project },
          10_000,
        ).catch(() => {})
      }
    }
    await client.close().catch(() => {})
    await rm(temporaryParent, { recursive: true, force: true })
  }
}
