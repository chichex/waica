// The web-export leg of the runtime e2e (issue #306, ADR 0039): a platformer
// and a third-person demo Project made by create_project through the built
// CLI, each exported with `waica export web`, its zip unpacked by the system
// `unzip` into a folder of a local server (/html/306/, as itch.io's CDN serves
// an HTML game from a folder) and opened inside a cross-origin iframe, as
// itch.io embeds it, in Chrome on the leg's Render Backend. Each build must
// draw through that backend, find its params beside index.html, load every
// texture and model (and in 3D Rapier's lazy chunk), never ask the server for
// anything outside its folder and carry nothing of the editor's; holding Right
// moves the platformer's Player. The platformer's coin art is moved into a
// subfolder of src/art first, so the build must carry it (issue #322, ADR
// 0049). Played again on a touch screen (ADR 0045), both Players move with
// the stick; the platformer jumps with A and third person orbits with a drag.
// It checks logical state, not pixels: the pixel-perfect and third-person legs
// check the pixels of the same two demos.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Where the server serves the game, as itch.io serves an upload from a folder of its CDN. */
const FOLDER = '/html/306/'
/** A Project per archetype, each with a params override the exported game must find beside its index.html. */
const PROJECTS = [
  { archetype: 'platformer', params: { Player: { PlatformerMotor: { moveSpeed: 7.25 } } }, rapier: false, movesRight: true, nestedArt: { file: 'waica-coin.png', prefab: 'src/objects/coin.object.json' } },
  { archetype: 'third-person', params: { Player: { Health: { max: 9 } } }, rapier: true, movesRight: false },
]
/** Written into the Project's editor-only file: no built file may carry it. */
const EDITOR_MARKER = 'waica-editor-only-306'
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ogg': 'audio/ogg',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.css': 'text/css',
}

async function findPackageRoot(entry, name) {
  for (let current = path.dirname(entry); current !== path.dirname(current); current = path.dirname(current)) {
    const manifest = path.join(current, 'package.json')
    if (existsSync(manifest) && JSON.parse(await readFile(manifest, 'utf8')).name === name) return current
  }
  throw new Error(`Cannot locate package root for ${name}`)
}

/** What `npm install` would leave: the checkout's @waica packages, three and Rapier, and the editor's vite as a symlink. */
async function installProject({ root, project, archetype, helpers }) {
  await helpers.materializeRuntimeDependencies(project, path.join(root, 'packages/engine'))
  for (const directory of ['behaviors', `archetype-${archetype}`]) {
    await helpers.copyPackage(path.join(root, 'packages', directory), path.join(project, 'node_modules/@waica', directory))
  }
  const requireFromEditor = createRequire(path.join(root, 'packages/editor/package.json'))
  await symlink(await findPackageRoot(requireFromEditor.resolve('vite'), 'vite'), path.join(project, 'node_modules/vite'), 'dir')
}

/** Moves a demo art file into src/art/pickups/ and points its prefab there. */
async function nestArt(project, { file, prefab }) {
  await mkdir(path.join(project, 'src/art/pickups'), { recursive: true })
  await rename(path.join(project, 'src/art', file), path.join(project, 'src/art/pickups', file))
  const json = path.join(project, prefab)
  const source = await readFile(json, 'utf8')
  assert.ok(source.includes(`src/art/${file}`), `${prefab} must use src/art/${file}`)
  await writeFile(json, source.replaceAll(`src/art/${file}`, `src/art/pickups/${file}`))
}

/** A demo Project whose main.ts hands its Game to the probes, with a params override and an editor file. */
async function makeProject({ root, mcp, helpers }, spec) {
  const project = path.join(mcp.parent, `web-export-${spec.archetype}`)
  const created = await mcp.call(mcp.client, 'create_project', { project_path: project, start: 'demo', archetype: spec.archetype })
  assert.equal(created.isError, undefined, `create_project(${spec.archetype}) failed: ${JSON.stringify(created)}`)
  await installProject({ root, project, archetype: spec.archetype, helpers })
  if (spec.nestedArt) await nestArt(project, spec.nestedArt)
  const main = path.join(project, 'src/main.ts')
  const source = await readFile(main, 'utf8')
  const anchor = '  game.registerSceneCatalog({ scenes, registry })'
  assert.ok(source.includes(anchor), 'the template main.ts must register its scene catalog')
  await writeFile(main, source.replace(anchor, `  Object.assign(window, { __waica: { game } })\n${anchor}`))
  await writeFile(path.join(project, 'public/waica.params.json'), `${JSON.stringify(spec.params)}\n`)
  await writeFile(path.join(project, 'src/editor.json'), `${JSON.stringify({ marker: EDITOR_MARKER })}\n`)
  return { project, name: JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8')).name }
}

function runCli(cliPath, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], { stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    child.stderr.on('data', (chunk) => (output += chunk))
    child.once('error', reject)
    child.once('exit', (code) => resolve({ code, output }))
  })
}

/** Exports the Project, checks what the CLI wrote, and unpacks the zip where the server serves FOLDER from. */
async function exportAndUnzip({ cliPath, project, name, site }) {
  const exported = await runCli(cliPath, ['export', 'web', project])
  assert.equal(exported.code, 0, `waica export web failed:\n${exported.output}`)
  assert.doesNotMatch(exported.output, /^ {2}! /m, `a new Project's web export must raise no warning:\n${exported.output}`)
  const zip = path.join(project, 'export', `${name}-web.zip`)
  assert.ok(existsSync(path.join(project, 'export', `${name}-web`, 'index.html')), 'the export must write the build folder')
  const folder = path.join(site, ...FOLDER.split('/').filter(Boolean))
  await mkdir(folder, { recursive: true })
  await execFileAsync('unzip', ['-q', zip, '-d', folder]).catch((error) => {
    throw new Error(error.code === 'ENOENT' ? 'the web-export leg unpacks the zip with the system `unzip`: install it' : `unzip failed: ${error.message}`, { cause: error })
  })
  assert.ok(existsSync(path.join(folder, 'index.html')), "the zip's index.html must sit at its root")
  const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
  for (const entry of files) {
    const text = await readFile(path.join(entry.parentPath, entry.name), 'latin1')
    assert.ok(!text.includes(EDITOR_MARKER), `${entry.name} carries src/editor.json, which is the editor's`)
  }
  return { folder, files: files.length, zipBytes: (await readFile(zip)).length }
}

/** The page on localhost that embeds the game from 127.0.0.1, as itch.io's page embeds its CDN's. */
function embeddingPage(port) {
  const game = `http://127.0.0.1:${port}${FOLDER}index.html`
  return `<!doctype html><body style="margin:0"><iframe id="game" src="${game}" width="960" height="540" allow="autoplay; fullscreen"></iframe></body>`
}

/** The built file a path under FOLDER names, or null for any other path, a malformed one included. */
function servedFile(folder, pathname) {
  if (!pathname.startsWith(FOLDER)) return null
  let relative
  try {
    relative = decodeURIComponent(pathname.slice(FOLDER.length))
  } catch {
    return null
  }
  const file = path.join(folder, relative)
  const inside = path.relative(folder, file)
  if (inside.startsWith('..') || path.isAbsolute(inside)) return null
  return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null
}

/**
 * The game's folder at FOLDER on 127.0.0.1, and on localhost a page that
 * embeds it in an iframe: two origins, as itch.io's page and its CDN are.
 * Every request outside FOLDER is answered 404, and recorded when the browser made it.
 */
async function startSite(folder) {
  const outside = []
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://site')
    const host = request.headers.host ?? ''
    if (pathname === '/' && host.startsWith('localhost:')) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(embeddingPage(server.address().port))
      return
    }
    const file = servedFile(folder, pathname)
    if (file === null) {
      // Only the browser's own requests count (Chrome sends Sec-Fetch-Mode on each): another process on the host may probe the port.
      if (pathname !== '/favicon.ico' && request.headers['sec-fetch-mode']) outside.push(`${host}${pathname} (referer ${request.headers.referer ?? 'none'})`)
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { 'content-type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream' })
    response.end(await readFile(file))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: server.address().port, outside, close: () => new Promise((resolve) => server.close(resolve)) }
}

/** The game's frame, once its Game is up and stepping. */
async function gameFrame(page) {
  await page.waitForFunction(() => globalThis.document.querySelector('#game')?.contentWindow !== null, null, { timeout: 30_000 })
  const frame = await (await page.$('#game')).contentFrame()
  await frame.waitForFunction(() => globalThis.__waica?.game?.time.now > 0.2, null, { timeout: 60_000 })
  return frame
}

/** Holds Right in the focused iframe: the Player must move right. */
async function playerMovesRight(page, frame) {
  await page.click('#game')
  const from = await frame.evaluate(() => globalThis.__waica.game.find('Player').position.x)
  await page.keyboard.down('ArrowRight')
  await frame.waitForFunction((x) => globalThis.__waica.game.find('Player').position.x > x + 1, from, { timeout: 10_000 })
  await page.keyboard.up('ArrowRight')
  const to = await frame.evaluate(() => globalThis.__waica.game.find('Player').position.x)
  return { from, to }
}

/** The live Game's backend, params, assets and physics, read in the game's frame once its assets are in. */
function gameState(frame, params) {
  return frame.evaluate(async (expected) => {
    const { game } = globalThis.__waica
    await game.assets.ready()
    const [[entity, byComponent]] = Object.entries(expected)
    const [[componentName, props]] = Object.entries(byComponent)
    const [[prop]] = Object.entries(props)
    const component = game.find(entity)?.components.find((candidate) => candidate.constructor.componentName === componentName)
    return { backend: game.backend, overrides: game.paramOverrides, value: component?.[prop], assets: game.assets.status, origin: globalThis.location.origin }
  }, params)
}

/** Every check on one exported Project, in its iframe; page errors are returned, for the caller's policy. */
async function playExport(page, spec, renderLeg) {
  const frame = await gameFrame(page)
  const state = await gameState(frame, spec.params)
  if (renderLeg) assert.equal(state.backend, renderLeg.backend, `the exported ${spec.archetype} must draw through ${renderLeg.backend}`)
  assert.deepEqual(state.overrides, spec.params, 'the exported game must load waica.params.json beside its index.html')
  const [[, byComponent]] = Object.entries(spec.params)
  assert.equal(state.value, Object.values(Object.values(byComponent)[0])[0], 'the override must reach its component')
  assert.equal(state.assets.failed, 0, `every texture and model must load from the build's folder; ${JSON.stringify(state.assets)}`)
  assert.ok(state.assets.loaded > 0, `the demo scene must have loaded its art; ${JSON.stringify(state.assets)}`)
  if (spec.rapier) await frame.waitForFunction(() => globalThis.__waica.game.physics.state === 'ready', null, { timeout: 60_000 })
  const moved = spec.movesRight ? await playerMovesRight(page, frame) : 'n/a'
  // A mouse-and-keyboard browser never shows the Touch Controls on its own (ADR 0045's 'auto').
  assert.equal(await frame.evaluate(() => globalThis.__waica.game.ui.touchControls.visible), false, 'no touch controls without a touch screen')
  return { archetype: spec.archetype, backend: state.backend, origin: state.origin, params: state.value, assets: state.assets, physics: spec.rapier ? 'ready' : 'n/a (2D)', moved }
}

/** The centre of a Touch Controls part, in the page's CSS px (the iframe's offset added), and its half width. */
async function touchPart(page, frame, name) {
  const box = await (await page.$('#game')).boundingBox()
  const rect = await frame.evaluate((part) => {
    const element = globalThis.__waica.game.ui.element('touch-controls')?.querySelector(`[data-touch="${part}"]`)
    const r = element?.getBoundingClientRect()
    return r && r.width > 0 && globalThis.getComputedStyle(element).display !== 'none' ? { x: r.left + r.width / 2, y: r.top + r.height / 2, radius: r.width / 2 } : null
  }, name)
  assert.ok(rect, `the touch controls must draw their ${name}`)
  return { x: box.x + rect.x, y: box.y + rect.y, radius: rect.radius }
}

/** One finger, through the browser's own touch input (CDP), as a phone's screen reports it. */
function finger(cdp, type, at) {
  return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: at.x, y: at.y, id: 1 }] })
}

/** Waits for the Player to stand still (it spawns in the air), polling its height every 200 ms. */
function playerSettles(frame) {
  const still = () => {
    const y = globalThis.__waica.game.find('Player').position.y
    const last = globalThis.__e2eLastY
    globalThis.__e2eLastY = y
    // A 3D body at rest on the ground still moves by rounding noise, so "still" is within a millimeter.
    return last !== undefined && Math.abs(last - y) < 1e-3
  }
  return frame.waitForFunction(still, null, { polling: 200, timeout: 10_000 })
}

async function jumpByTouch({ page, frame, cdp }, startHeight) {
  const a = await touchPart(page, frame, 'A')
  await finger(cdp, 'touchStart', a)
  await finger(cdp, 'touchEnd', a)
  await frame.waitForFunction((y) => globalThis.__waica.game.find('Player').position.y > y + 0.5, startHeight, { timeout: 10_000 })
}

async function moveByTouch({ page, frame, cdp }, from) {
  const stick = await touchPart(page, frame, 'stick')
  await finger(cdp, 'touchStart', stick)
  await finger(cdp, 'touchMove', { x: stick.x + stick.radius * 0.9, y: stick.y })
  await frame.waitForFunction(({ x, z, orbit }) => {
    const at = globalThis.__waica.game.find('Player').position
    return orbit ? Math.hypot(at.x - x, at.z - z) > 0.5 : at.x > x + 1
  }, from, { timeout: 10_000 })
  await finger(cdp, 'touchEnd', stick)
  await frame.waitForFunction(() => globalThis.__waica.game.input.heldActions().length === 0, null, { timeout: 10_000 })
}

/** Orbit with one free finger on a scrollable page; successive moves must keep turning, not scroll it. */
async function orbitByTouch({ page, frame, cdp }) {
  const box = await (await page.$('#game')).boundingBox()
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const state = () => frame.evaluate(() => ({ yaw: globalThis.__waica.game.cameraYaw, scroll: globalThis.scrollY }))
  const scrollable = await frame.evaluate(() => {
    const spacer = globalThis.document.createElement('div')
    spacer.style.height = '500px'
    globalThis.document.body.append(spacer)
    return globalThis.document.documentElement.scrollHeight > globalThis.innerHeight
  })
  assert.ok(scrollable, 'the game page must be able to scroll')
  const before = await state()
  await finger(cdp, 'touchStart', at)
  for (const distance of [40, 110]) {
    const { yaw } = await state()
    await finger(cdp, 'touchMove', { x: at.x + distance, y: at.y - distance })
    await frame.waitForFunction((from) => globalThis.__waica.game.cameraYaw !== from, yaw, { timeout: 10_000 })
  }
  await finger(cdp, 'touchEnd', at)
  const after = await state()
  assert.notEqual(after.yaw, before.yaw, 'dragging the free area must turn the orbit camera')
  assert.equal(after.scroll, before.scroll, 'looking around must not scroll the page')
  return { before, after }
}

async function playByTouch(page, archetype) {
  const frame = await gameFrame(page)
  const coarse = await frame.evaluate(() => globalThis.matchMedia('(pointer: coarse)').matches)
  assert.ok(coarse, 'a touch screen must report a coarse primary pointer')
  await frame.waitForFunction(() => globalThis.__waica.game.ui.touchControls.visible, null, { timeout: 10_000 })
  const cdp = await page.context().newCDPSession(page)
  const touch = { page, frame, cdp }
  const player = () => frame.evaluate(() => ({ ...globalThis.__waica.game.find('Player').position }))
  await playerSettles(frame)
  const start = await player()
  const orbit = archetype === 'third-person'
  if (!orbit) await jumpByTouch(touch, start.y)
  const from = await player()
  await moveByTouch(touch, { ...from, orbit })
  const moved = await player()
  const gesture = orbit ? { looked: await orbitByTouch(touch) } : { jumped: from }
  return { visible: true, coarse, start, moved, ...gesture }
}

/** A page of the browser on the site, its page errors collected into `pageErrors`; `hasTouch` makes it a touch screen. */
async function openSite(browser, { site, pageErrors, hasTouch = false }) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 600 }, hasTouch })
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  await page.goto(`http://localhost:${site.port}/`)
  return page
}

async function checkInBrowser({ chrome, playwright, renderLeg, site, spec }) {
  const browser = await playwright.chromium.launch({ executablePath: chrome.executablePath, headless: true, args: renderLeg?.chromeArgs ?? [] })
  try {
    const pageErrors = []
    const page = await openSite(browser, { site, pageErrors })
    const played = await playExport(page, spec, renderLeg)
    // One game at a time: a second WebGPU page beside the first can drop the first one's device on SwiftShader.
    await page.close()
    const touchPage = await openSite(browser, { site, pageErrors, hasTouch: true })
    const result = { ...played, touch: await playByTouch(touchPage, spec.archetype) }
    assert.deepEqual(site.outside, [], 'the exported game must ask for nothing outside its folder')
    assert.deepEqual(pageErrors, [], 'the exported game must raise no page error')
    return result
  } finally {
    await browser.close()
  }
}

/** One Project made, exported, unzipped, served and played. */
async function exportOne(context, spec) {
  const { project, name } = await makeProject(context, spec)
  const unzipped = await exportAndUnzip({ cliPath: context.cliPath, project, name, site: path.join(context.mcp.parent, `web-export-site-${spec.archetype}`) })
  const site = await startSite(unzipped.folder)
  try {
    return { files: unzipped.files, zipBytes: unzipped.zipBytes, ...(await checkInBrowser({ ...context, site, spec })) }
  } finally {
    await site.close()
  }
}

/** The whole web-export leg; `helpers` and `mcp` are runtime-e2e.mjs's own. */
export async function runWebExportLeg(context) {
  const startedAt = Date.now()
  const projects = []
  for (const spec of PROJECTS) projects.push(await exportOne(context, spec))
  return { webExport: { durationMs: Date.now() - startedAt, projects } }
}
