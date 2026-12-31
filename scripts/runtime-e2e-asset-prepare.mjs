// The asset-prepare leg of the runtime e2e (issue #409), on WebGL2 alone: it counts
// WebGL2 calls. A page of its own wraps the context's image uploads, compileShader,
// linkProgram and deleteTexture before any Game exists, readies a sheet and counts what
// the one frame costs that two AnimatedSprites first show it in, with a sprite of no
// texture between them, so the sheet draws as two runs. No textured sprite was drawn
// before that frame: the shader is one for every sheet, so an earlier sprite would have
// compiled it. After `prepare()` the frame must upload, compile and link nothing, in a
// plain, a lit, a Post Effects and a pixel-perfect scene. The control only calls
// `preload()`, and each of its counters must see the work left to that frame, or a
// broken counter would pass as a prepared sheet. Next, the main use: `prepare()` in the
// middle of play, with another sheet on screen, which every frame drawn before it ends
// must keep showing, and then the new one appears at no cost. Then `release()` must free
// the texture of a prepared sheet nothing shows, and keep, with a warning, one that is
// on screen. Then, what shares one upload (issue #428): runtime-e2e-asset-sharing.mjs. Last,
// what a scene that takes the place of another costs (issue #410): runtime-e2e-scene-restart.mjs.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkSharing, installSharers, isGreen, isRed } from './runtime-e2e-asset-sharing.mjs'
import { checkRestarts, COSTS, installLevels, installPlayer } from './runtime-e2e-scene-restart.mjs'

const VIEWPORT = { width: 320, height: 180 }
/** Frames drawn before the sheet appears: everything else of the scene is on the GPU by then. */
const WARM_FRAMES = 3
/** Longer than any run in the page takes on SwiftShader; one that never settles fails here. */
const RUN_TIMEOUT_MS = 60_000

const SCENES = [
  { name: 'plain', render: {} },
  { name: 'lit', render: { lighting: { ambient: { intensity: 0.5 } } }, torch: true },
  { name: 'post', render: { post: { vignette: { intensity: 0.5, radius: 0.5 } } } },
  { name: 'pixel-perfect', render: { pixelPerfect: true }, resolution: { width: 160, height: 90 } },
]

const PAGE = `<!doctype html>
<html>
  <body style="margin:0">
    <canvas id="game" style="display:block;width:${VIEWPORT.width}px;height:${VIEWPORT.height}px"></canvas>
    <script type="module" src="/src/main.js"></script>
  </body>
</html>
`

// The functions down to `free` run in the page, serialized by Playwright: each reads
// only its argument and the globals the init scripts and the page's module set.

/** Before the page's own scripts: `__gpuCalls`, whose take() returns the counted WebGL2 calls since the last take and alive() the textures and programs created and not deleted since. */
export function countGpuCalls() {
  const counters = { texImage2D: 'uploads', texSubImage2D: 'uploads', compileShader: 'compiles', linkProgram: 'links', deleteTexture: 'freed' }
  const lives = { createTexture: ['textures', 1], deleteTexture: ['textures', -1], createProgram: ['programs', 1], deleteProgram: ['programs', -1] }
  const zero = () => ({ uploads: 0, compiles: 0, links: 0, freed: 0 })
  let counts = zero()
  const alive = { textures: 0, programs: 0 }
  const prototype = globalThis.WebGL2RenderingContext.prototype
  const onCall = (method, count) => {
    const original = prototype[method]
    prototype[method] = function counted(...args) {
      count()
      return original.apply(this, args)
    }
  }
  for (const [method, counter] of Object.entries(counters)) {
    onCall(method, () => {
      counts[counter] += 1
    })
  }
  for (const [method, [kind, change]] of Object.entries(lives)) {
    onCall(method, () => {
      alive[kind] += change
    })
  }
  globalThis.__gpuCalls = {
    take() {
      const taken = counts
      counts = zero()
      return taken
    },
    alive: () => ({ ...alive }),
  }
}

/** Before the page's own scripts: `__stage`, what the runs below build their Game, sheets and frames with. */
function installStage() {
  const canvas = () => globalThis.document.querySelector('#game')
  const spots = [-3, 3]
  globalThis.__stage = {
    /** The world x of the two places a sheet shows at, which colors() reads. */
    spots,
    open: (resolution) => new globalThis.__waica.Game({ canvas: canvas(), resolution }),
    /** The url of a new 256×128 sheet, wholly red or in one column per color of `colors`. */
    async sheet(...colors) {
      const image = new globalThis.OffscreenCanvas(256, 128)
      const context = image.getContext('2d')
      const columns = colors.length > 0 ? colors : ['#ff0000']
      const width = image.width / columns.length
      for (const [index, color] of columns.entries()) {
        context.fillStyle = color
        context.fillRect(index * width, 0, width, image.height)
      }
      return globalThis.URL.createObjectURL(await image.convertToBlob())
    },
    /** Resolves once the next frame was drawn: the hook runs before the draw, a promise's continuation after the whole frame. */
    drawn: (game) => new Promise((resolve, reject) => {
      const late = setTimeout(() => reject(new Error('no frame was drawn in 10 s')), 10_000)
      const off = game.onFrame(() => {
        clearTimeout(late)
        off()
        resolve()
      })
    }),
    /** What the canvas shows at `places`, the two spots unless given; read right after drawn(), before the page composites. */
    colors(game, places = spots.map((x) => ({ x, y: 0 }))) {
      const { width, height } = canvas()
      const context = new globalThis.OffscreenCanvas(width, height).getContext('2d')
      context.drawImage(canvas(), 0, 0)
      return places.map(({ x, y }) => {
        const at = game.worldToScreen({ x, y, z: 0 })
        return [...context.getImageData(Math.round(at.x), Math.round(at.y), 1, 1).data]
      })
    },
  }
}

/** Before the page's own scripts: `__cast`, the scene the sheet appears in and the sprites that show it. */
function installCast() {
  globalThis.__cast = {
    /** Loads a scene with no textured sprite and draws `frames` of it. */
    async show(game, { render, torch, frames }) {
      const { AnimatedSprite, Light, Sprite, StateMachine, loadScene } = globalThis.__waica
      const entities = [{ name: 'Between', components: [{ type: 'Sprite', props: { color: 0x2266ff, width: 2, height: 2, layer: 1 } }] }]
      if (torch) entities.push({ name: 'Torch', components: [{ type: 'Light', props: {} }] })
      loadScene(game, { waicaScene: 3, render, entities }, { components: { AnimatedSprite, Light, Sprite, StateMachine } })
      await game.ready()
      game.start()
      for (let frame = 0; frame < frames; frame += 1) await globalThis.__stage.drawn(game)
    },
    /** An AnimatedSprite of `sheet` at one of the two spots: 0 is drawn before the untextured sprite, 1 after it. */
    spawn(game, sheet, spot) {
      const entity = game.spawn(`Sheet ${spot}`)
      entity.position.x = globalThis.__stage.spots[spot]
      entity.add(globalThis.__waica.AnimatedSprite, { texture: sheet, cols: 4, rows: 2, width: 2, height: 2, layer: spot * 2 })
      return entity
    },
    /** `sheet` at both spots. */
    spawnPair(game, sheet) {
      for (const spot of [0, 1]) this.spawn(game, sheet, spot)
    },
  }
}

/** Readies a sheet with `method` and counts the calls of the frame it first shows in. */
async function appear({ method, scene, frames }) {
  const { __gpuCalls: calls, __stage: stage, __cast: cast } = globalThis
  const game = stage.open(scene.resolution)
  const sheet = await stage.sheet()
  calls.take()
  if (method === 'prepare') await game.assets.prepare([sheet], { pixelArt: true })
  else await game.assets.preload([sheet])
  const readied = calls.take()
  await cast.show(game, { ...scene, frames })
  cast.spawnPair(game, sheet)
  calls.take()
  await stage.drawn(game)
  return { backend: game.backend, readied, appeared: calls.take(), colors: stage.colors(game) }
}

/**
 * Prepares a red sheet while the loop draws a green one, then shows it beside the green one and counts that frame's
 * calls. The green sprite changes spot before every frame, so a frame that never reached the canvas cannot pass for
 * the last one that did.
 */
async function appearInPlay({ frames }) {
  const { __gpuCalls: calls, __stage: stage, __cast: cast } = globalThis
  const game = stage.open()
  const [shown, sheet] = [await stage.sheet('#00ff00'), await stage.sheet()]
  await game.assets.preload([shown])
  await cast.show(game, { render: {}, frames })
  const playing = cast.spawn(game, shown, 0)
  await stage.drawn(game)
  // prepare() may end before a frame is drawn, so each compile settles `frames` frames late. three is done with it by
  // then: those frames show that what a compile leaves behind breaks none, not how one looks while three still compiles.
  let held = 0
  const compile = game.renderer.compileAsync.bind(game.renderer)
  game.renderer.compileAsync = async (...args) => {
    await compile(...args)
    for (let frame = 0; frame < frames; frame += 1) {
      await stage.drawn(game)
      held += 1
    }
  }
  calls.take()
  let preparing = true
  const prepared = game.assets.prepare([sheet], { pixelArt: true }).finally(() => {
    preparing = false
  })
  const during = []
  for (let spot = 1; preparing; spot = 1 - spot) {
    playing.position.x = stage.spots[spot]
    await stage.drawn(game)
    during.push(stage.colors(game)[spot])
  }
  await prepared
  playing.position.x = stage.spots[0]
  cast.spawn(game, sheet, 1)
  const readied = calls.take()
  await stage.drawn(game)
  return { backend: game.backend, held, during, readied, appeared: calls.take(), colors: stage.colors(game) }
}

/** Releases a prepared sheet nothing shows, then one on screen, counting the calls and warnings of each. */
async function free({ frames }) {
  const { __gpuCalls: calls, __stage: stage, __cast: cast } = globalThis
  const game = stage.open()
  const unused = await stage.sheet()
  const shown = await stage.sheet()
  await game.assets.prepare([unused, shown], { pixelArt: true })
  await cast.show(game, { render: {}, frames })
  cast.spawnPair(game, shown)
  await stage.drawn(game)
  const warnings = []
  globalThis.console.warn = (...args) => warnings.push(args.join(' '))
  const release = (sheet) => {
    calls.take()
    game.assets.release([sheet])
    return { freed: calls.take().freed, warnings: warnings.splice(0) }
  }
  const result = { unused: release(unused), shown: release(shown) }
  await stage.drawn(game)
  return { ...result, colors: stage.colors(game) }
}

/** One scene: the prepared sheet's first frame costs nothing, and the control shows every counter would have seen it. */
export function assertAppearance(name, { prepared, preloaded }) {
  const detail = JSON.stringify({ prepared, preloaded })
  for (const cost of COSTS) {
    assert.ok(prepared.readied[cost] > 0, `${name}: prepare() must do the ${cost} itself; ${detail}`)
    assert.equal(prepared.appeared[cost], 0, `${name}: the first frame of a prepared sheet must have no ${cost}; ${detail}`)
    assert.equal(preloaded.readied[cost], 0, `${name}: preload() must leave the ${cost} to the first frame; ${detail}`)
    assert.ok(preloaded.appeared[cost] > 0, `${name}: the first frame of a preloaded sheet must have ${cost}, or the count proves nothing; ${detail}`)
  }
  for (const run of [prepared, preloaded]) {
    assert.equal(run.backend, 'webgl2', `${name}: the counts are of WebGL2 calls; ${detail}`)
    assert.ok(run.colors.every(isRed), `${name}: both sprites must show the sheet in the counted frame; ${detail}`)
  }
}

/** The sheet on screen shows in every frame drawn while another is prepared, and that one then appears at no cost. */
export function assertInPlay(result) {
  const detail = JSON.stringify(result)
  assert.equal(result.backend, 'webgl2', `in play: the counts are of WebGL2 calls; ${detail}`)
  assert.ok(result.held > 0, `in play: frames must be drawn before prepare() ends, or the case proves nothing; ${detail}`)
  assert.ok(result.during.every(isGreen), `in play: every frame drawn before prepare() ends must show the sheet on screen; ${detail}`)
  assert.ok(result.readied.uploads > 0, `in play: prepare() must do the uploads itself; ${detail}`)
  for (const cost of COSTS) {
    assert.equal(result.appeared[cost], 0, `in play: the first frame of the prepared sheet must have no ${cost}; ${detail}`)
  }
  assert.ok(isGreen(result.colors[0]) && isRed(result.colors[1]), `in play: both sheets must show in the counted frame; ${detail}`)
}

/** An unused sheet's texture is freed in silence; the one on screen stays there, and the console says so. */
export function assertRelease(result) {
  const detail = JSON.stringify(result)
  assert.deepEqual(result.unused, { freed: 1, warnings: [] }, `releasing an unused prepared sheet must free its one texture; ${detail}`)
  assert.equal(result.shown.freed, 0, `releasing a sheet on screen must free nothing; ${detail}`)
  assert.equal(result.shown.warnings.length, 1, `releasing a sheet on screen must warn once; ${detail}`)
  assert.match(result.shown.warnings[0], /is still in use/, `the warning must say why; ${detail}`)
  assert.ok(result.colors.every(isRed), `the sheet on screen must still show; ${detail}`)
}

/** Serves a Project with Vite, as its dev server does, to a page that no Run Session drives. */
export async function serveProject(project, viteBin) {
  const viteRoot = path.dirname(path.dirname(viteBin))
  const { createServer } = await import(pathToFileURL(path.join(viteRoot, 'dist/node/index.js')).href)
  const server = await createServer({ root: project, configFile: false, logLevel: 'error', server: { host: '127.0.0.1' } })
  await server.listen()
  return server
}

/** The page's project, served. */
async function servePage({ parent, viteBin, engineRoot, helpers }) {
  const project = path.join(parent, 'waica-asset-prepare')
  await mkdir(path.join(project, 'src'), { recursive: true })
  await writeFile(path.join(project, 'package.json'), `${JSON.stringify({ name: 'waica-asset-prepare', private: true, type: 'module' })}\n`)
  await writeFile(path.join(project, 'index.html'), PAGE)
  await writeFile(path.join(project, 'src/main.js'), `import * as waica from '@waica/engine'\nglobalThis.__waica = waica\n`)
  await helpers.materializeRuntimeDependencies(project, engineRoot)
  return serveProject(project, viteBin)
}

/** Runs `run` in a fresh load of the page, so each has a Game, a context and counters of its own. */
export async function inFreshPage({ page, url, timeoutMs = RUN_TIMEOUT_MS }, run, argument) {
  await page.goto(url)
  await page.waitForFunction(() => globalThis.__waica !== undefined, null, { timeout: timeoutMs })
  let timer
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${run.name}(${JSON.stringify(argument)}) did not settle in ${timeoutMs} ms`)), timeoutMs)
  })
  try {
    return await Promise.race([page.evaluate(run, argument), late])
  } finally {
    clearTimeout(timer)
  }
}

/** Every scene, prepared and only preloaded, then a prepare() in play, then the releases, then what shares an upload, then the scenes that replace another. */
async function checkInPage(stage) {
  const appearances = {}
  for (const scene of SCENES) {
    const prepared = await inFreshPage(stage, appear, { method: 'prepare', scene, frames: WARM_FRAMES })
    const preloaded = await inFreshPage(stage, appear, { method: 'preload', scene, frames: WARM_FRAMES })
    assertAppearance(scene.name, { prepared, preloaded })
    appearances[scene.name] = { prepared: prepared.appeared, preloaded: preloaded.appeared }
  }
  const { during, ...inPlay } = await inFreshPage(stage, appearInPlay, { frames: WARM_FRAMES })
  assertInPlay({ during, ...inPlay })
  const release = await inFreshPage(stage, free, { frames: WARM_FRAMES })
  assertRelease(release)
  const inPage = (run, argument) => inFreshPage(stage, run, argument)
  const sharing = await checkSharing(inPage, WARM_FRAMES)
  const restarts = await checkRestarts(inPage, SCENES)
  return { appearances, inPlay: { ...inPlay, framesDuring: during.length }, release, sharing, restarts }
}

/** The whole asset-prepare leg; `helpers` are runtime-e2e.mjs's own. */
export async function runAssetPrepareLeg({ parent, chrome, viteBin, engineRoot, playwright, renderLeg, helpers }) {
  if (renderLeg && renderLeg.backend !== 'webgl2') return { assetPrepare: `skipped on ${renderLeg.backend}: it counts WebGL2 calls` }
  const startedAt = Date.now()
  const server = await servePage({ parent, viteBin, engineRoot, helpers })
  let browser = null
  try {
    browser = await playwright.chromium.launch({ executablePath: chrome.executablePath, headless: true, args: renderLeg?.chromeArgs ?? [] })
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    for (const script of [countGpuCalls, installStage, installCast, installSharers, installLevels, installPlayer]) await page.addInitScript(script)
    const result = await checkInPage({ page, url: server.resolvedUrls.local[0] })
    assert.deepEqual(pageErrors, [], 'the page must raise no error')
    return { assetPrepare: { durationMs: Date.now() - startedAt, ...result } }
  } finally {
    await browser?.close()
    await server.close()
  }
}
