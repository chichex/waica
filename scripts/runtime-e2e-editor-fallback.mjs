// The editor-fallback leg of the runtime e2e (issue #305, ADR 0048): the built
// CLI started as `waica <folder>` on an empty folder, and the bundled editor
// it serves opened in Chrome with `showDirectoryPicker` removed before the
// page loads, as Safari and Firefox lack it. Home must offer the Served Folder
// instead of the folder cards, create a platformer straight into it (text
// and art bytes on disk), name the storage mode in the toolbar, save an
// inspector edit as a one-line change of the scene file, and reopen the
// project on a reload. A page of another origin must not reach the file API,
// and the server must not answer on any address but loopback.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { connect, createServer as createNetServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { expectsBlankLighting } from './runtime-e2e-lighting.mjs'

const FOLDER = 'fallback-game'
const SCENE_PATH = 'src/scenes/main.scene.json'
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
/** The Served Folder's file API, as packages/cli/src/project-api.ts serves it. */
const API = '/__waica/project'
const API_HEADER = 'x-waica-editor'
/** Longer than the editor's 600 ms save debounce, with margin. */
const SAVE_TIMEOUT_MS = 10_000

/** A port nothing listens on. */
async function freePort() {
  const server = createNetServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

/** `waica <folder> --no-open --port <port>`, ready once it prints its project folder line. */
export async function startCli({ cliPath, folder }) {
  const port = await freePort()
  const child = spawn(process.execPath, [cliPath, folder, '--no-open', '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  const ready = new Promise((resolve, reject) => {
    const onData = (chunk) => {
      output += chunk
      if (/project folder: .+/.test(output)) resolve()
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.once('exit', (code) => reject(new Error(`waica ${path.basename(folder)} exited with ${code} before serving:\n${output}`)))
  })
  const timer = setTimeout(() => child.kill('SIGKILL'), 30_000)
  try {
    await ready
  } finally {
    clearTimeout(timer)
  }
  const stop = async () => {
    if (child.exitCode !== null) return
    const exited = new Promise((resolve) => child.once('exit', resolve))
    child.kill('SIGTERM')
    await exited
  }
  return { url: `http://localhost:${port}/`, port, output: () => output, stop }
}

/** Takes the File System Access API away before any page script runs: the page sees Safari's or Firefox's window. */
function removeDirectoryPicker() {
  for (const target of [globalThis, globalThis.Window?.prototype]) {
    if (target && Object.hasOwn(target, 'showDirectoryPicker')) delete target.showDirectoryPicker
  }
}

/** Home without the folder API: the Served Folder offered, the folder cards off. */
async function checkHome(page) {
  assert.equal(await page.evaluate(() => typeof globalThis.showDirectoryPicker), 'undefined', 'the init script must remove showDirectoryPicker')
  const card = page.getByRole('button', { name: new RegExp(`Create a project in “${FOLDER}”`) })
  await card.waitFor({ timeout: 30_000 })
  assert.equal(await page.getByRole('button', { name: /Create project/ }).isDisabled(), true, 'Create project needs the folder API')
  assert.equal(await page.getByRole('button', { name: /Open project/ }).isDisabled(), true, 'Open project needs the folder API')
  assert.match(await page.locator('.home-warn').innerText(), /It edits the folder the waica CLI serves instead/)
  return card
}

/** Picks the platformer demo in the archetype picker and creates it in the Served Folder. */
async function createPlatformer(page, card) {
  await card.click()
  await page.getByRole('button', { name: /Platformer/ }).first().click()
  assert.equal(await page.getByRole('textbox').inputValue(), FOLDER, 'the name starts as the folder name')
  await page.getByRole('button', { name: `Create in ${FOLDER}` }).click()
  const chip = page.locator('.ed-mode-chip')
  await chip.waitFor({ timeout: 60_000 })
  return { mode: await chip.innerText(), title: await chip.getAttribute('title') }
}

/** What the create wrote to disk: the project's text files and its art as real PNG bytes. */
async function checkCreatedOnDisk(folder) {
  const pkg = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8'))
  assert.equal(pkg.name, FOLDER)
  const game = JSON.parse(await readFile(path.join(folder, 'src/game.json'), 'utf8'))
  assert.equal(game.archetype, 'platformer')
  const scene = JSON.parse(await readFile(path.join(folder, SCENE_PATH), 'utf8'))
  assert.ok(scene.entities.some((entity) => entity.name === 'Player'), 'the demo scene must hold the Player')
  const art = (await readdir(path.join(folder, 'src/art'))).filter((name) => name.endsWith('.png'))
  assert.ok(art.length > 0, 'the demo must write its art')
  for (const name of art) {
    const bytes = await readFile(path.join(folder, 'src/art', name))
    assert.deepEqual([...bytes.subarray(0, 8)], PNG_SIGNATURE, `src/art/${name} must be a real PNG, written byte for byte`)
  }
  return { art: art.length }
}

/** Polls the scene on disk until `check` holds. */
async function waitForScene(folder, check, what) {
  const deadline = Date.now() + SAVE_TIMEOUT_MS
  let text = ''
  while (Date.now() < deadline) {
    text = await readFile(path.join(folder, SCENE_PATH), 'utf8')
    if (check(JSON.parse(text))) return text
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`the scene on disk never showed ${what}:\n${text}`)
}

/** Opens the main scene, selects the Player and sets its x in the Inspector; the save must change one line. */
async function editPlayerX(page, folder) {
  const before = await readFile(path.join(folder, SCENE_PATH), 'utf8')
  const x = JSON.parse(before).entities.find((entity) => entity.name === 'Player').position[0] + 3
  await page.getByRole('button', { name: /🎬 main/ }).first().click()
  await page.getByRole('button', { name: /Player$/ }).first().click()
  const positionRow = page.locator('span', { hasText: /^position$/ }).locator('..')
  await positionRow.getByRole('spinbutton').first().fill(String(x))
  const after = await waitForScene(folder, (scene) => scene.entities.find((entity) => entity.name === 'Player')?.position[0] === x, `the Player at x = ${x}`)
  const [was, now] = [before.split('\n'), after.split('\n')]
  assert.equal(now.length, was.length, 'the save must keep the file shape: same line count')
  const changed = now.filter((line, index) => line !== was[index])
  assert.equal(changed.length, 1, `the save must change one line, a clean git diff; changed:\n${changed.join('\n')}`)
  return { x, changedLine: changed[0].trim() }
}

/** A page of another origin tries the file API: every attempt must fail, and the file must not change. */
async function attackFromAnotherOrigin(browser, { port, folder }) {
  const page = await browser.newPage()
  const site = createServer((request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>elsewhere</title>'))
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
  try {
    await page.goto(`http://127.0.0.1:${site.address().port}/`)
    const gameBefore = await readFile(path.join(folder, 'src/game.json'), 'utf8')
    const outcome = await page.evaluate(async ({ origin, api, header }) => {
      const attempt = (input, init) => fetch(input, init).then((response) => `answered ${response.status} ${response.type}`, () => 'blocked')
      const file = `${origin}${api}/file?path=src%2Fgame.json`
      return {
        read: await attempt(`${origin}${api}`, { headers: { [header]: '1' } }),
        write: await attempt(file, { method: 'PUT', headers: { [header]: '1' }, body: 'pwned' }),
        simplePost: await attempt(file, { method: 'POST', mode: 'no-cors', body: 'pwned' }),
      }
    }, { origin: `http://localhost:${port}`, api: API, header: API_HEADER })
    assert.equal(outcome.read, 'blocked', 'another origin must not read the API')
    assert.equal(outcome.write, 'blocked', 'another origin must not write through the API')
    // A form-like POST needs no preflight: the browser sends it, but the page reads nothing back.
    assert.match(outcome.simplePost, /^(blocked|answered 0 opaque)$/, 'a no-cors request from another origin must get no readable answer')
    assert.equal(await readFile(path.join(folder, 'src/game.json'), 'utf8'), gameBefore, 'nothing another origin sent may reach the folder')
    return outcome
  } finally {
    await page.close()
    await new Promise((resolve) => site.close(resolve))
  }
}

/** The server listens on loopback only: a connection to this host's other address is refused. */
async function checkLoopbackOnly(port) {
  const address = Object.values(os.networkInterfaces()).flat().find((entry) => entry && entry.family === 'IPv4' && !entry.internal)?.address
  if (!address) return 'no other IPv4 address on this host'
  const outcome = await new Promise((resolve) => {
    const socket = connect({ host: address, port })
    socket.once('connect', () => {
      socket.destroy()
      resolve('connected')
    })
    socket.once('error', (error) => resolve(error.code))
  })
  assert.notEqual(outcome, 'connected', `the editor's server must not answer on ${address}`)
  return `${address}: ${outcome}`
}

/** Every browser check on one running CLI; page errors are returned, for the caller's policy. */
async function driveEditor({ chrome, playwright, renderLeg, cli, folder }) {
  const browser = await playwright.chromium.launch({ executablePath: chrome.executablePath, headless: true, args: renderLeg?.chromeArgs ?? [] })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await context.addInitScript(removeDirectoryPicker)
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    await page.goto(cli.url)
    const created = await createPlatformer(page, await checkHome(page))
    assert.equal(created.mode, 'folder via waica CLI', 'the toolbar must name the storage mode')
    assert.ok(created.title?.includes(folder), `the mode chip must say where the files go: ${created.title}`)
    const onDisk = await checkCreatedOnDisk(folder)
    const edit = await editPlayerX(page, folder)
    await page.reload()
    await page.locator('.ed-mode-chip', { hasText: 'folder via waica CLI' }).waitFor({ timeout: 30_000 })
    const attack = await attackFromAnotherOrigin(browser, { port: cli.port, folder })
    return { mode: created.mode, ...onDisk, edit, reopenedOnReload: true, attack, pageErrors }
  } finally {
    await browser.close()
  }
}

/** The whole editor-fallback leg. */
export async function runEditorFallbackLeg({ cliPath, chrome, playwright, renderLeg, parent }) {
  const startedAt = Date.now()
  const folder = path.join(parent, `${FOLDER}-${renderLeg?.backend ?? 'default'}`, FOLDER)
  await mkdir(folder, { recursive: true })
  const cli = await startCli({ cliPath, folder })
  try {
    const loopbackOnly = await checkLoopbackOnly(cli.port)
    const { pageErrors, ...result } = await driveEditor({ chrome, playwright, renderLeg, cli, folder })
    const distinctErrors = [...new Set(pageErrors)]
    const report = { durationMs: Date.now() - startedAt, loopbackOnly, ...result, pageErrors: distinctErrors }
    // CI's Linux WebGPU loses its SwiftShader device (issues #151, #262): its page errors are only reported there, as the editor-3d leg does.
    if (expectsBlankLighting(renderLeg?.backend)) return { editorFallback: { ...report, expectedBlank: 'https://github.com/chichex/waica/issues/151' } }
    assert.deepEqual(distinctErrors, [], 'the editor must raise no page error')
    return { editorFallback: report }
  } catch (error) {
    throw new Error(`${error.message}\nwaica ${FOLDER} output:\n${cli.output()}`, { cause: error })
  } finally {
    await cli.stop()
  }
}
