// The third-party archetype leg of the runtime e2e (issue #303, ADR 0051): an
// archetype package waica does not ship, templates/archetype installed as
// `waica-archetype-arena` in a folder, made into a Project by the MCP's
// create_project, validated with zero errors, played in a Run Session (its
// own Bobber component moves a gem), then opened in the bundled editor the
// built CLI serves as `waica <folder>`: the trust question names the package,
// the editor shows the package's prefabs and component, a reload does not ask
// again, and no request leaves the machine.
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { startCli } from './runtime-e2e-editor-fallback.mjs'
import { expectsBlankLighting } from './runtime-e2e-lighting.mjs'

const FOLDER = 'arena-game'
const PACKAGE = 'waica-archetype-arena'
/** Gem-1's y in the demo scene, before its Bobber moves it. */
const GEM_Y = 2

/**
 * A copied workspace package as npm installs the published one: its
 * `publishConfig` fields (exports pointing at dist/) in place of the
 * workspace's (pointing at src/*.ts, which Node does not load from
 * node_modules). The MCP imports the third-party package with Node, and the
 * package imports these two.
 */
async function asPublished(packageRoot) {
  const manifestPath = path.join(packageRoot, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  await writeFile(manifestPath, `${JSON.stringify({ ...manifest, ...manifest.publishConfig }, null, 2)}\n`)
}

/** The folder as `npm install waica-archetype-arena` leaves it: package.json and node_modules, nothing else. */
async function installFolder({ root, mcp, engineRoot, renderLeg, helpers }) {
  const folder = path.join(mcp.parent, `third-party-${renderLeg?.backend ?? 'default'}`, FOLDER)
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, 'package.json'), `${JSON.stringify({ name: FOLDER, version: '1.0.0', dependencies: { [PACKAGE]: '^1.0.0' } }, null, 2)}\n`)
  await helpers.copyPackage(path.join(root, 'templates/archetype'), path.join(folder, 'node_modules', PACKAGE))
  // Its peers, as the install puts them beside it.
  await helpers.materializeRuntimeDependencies(folder, engineRoot)
  await helpers.copyPackage(path.join(root, 'packages/behaviors'), path.join(folder, 'node_modules/@waica/behaviors'))
  for (const name of ['engine', 'behaviors']) await asPublished(path.join(folder, 'node_modules/@waica', name))
  return folder
}

/** create_project around the install, then the Project made runnable here as runtime-e2e.mjs's makeDemoProject does. */
async function createProject({ mcp, helpers, viteBin }, folder) {
  const created = await helpers.call(mcp.client, 'create_project', { project_path: folder, start: 'demo', archetype_package: PACKAGE })
  assert.equal(created.isError, undefined, `create_project(archetype_package) failed: ${JSON.stringify(created)}`)
  const game = JSON.parse(await readFile(path.join(folder, 'src/game.json'), 'utf8'))
  assert.deepEqual([game.archetype, game.archetypePackage], ['arena', PACKAGE], 'src/game.json must name the archetype and its package')
  const manifestPath = path.join(folder, 'package.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  assert.equal(manifest.dependencies[PACKAGE], '^1.0.0', 'the installed spec must be kept')
  manifest.scripts.dev = `node ${JSON.stringify(viteBin)}`
  delete manifest.devDependencies
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  await rm(path.join(folder, 'vite.config.ts'), { force: true })
  return { createdFiles: created.structuredContent.createdFiles.length }
}

/** validate_project: not one error. */
async function validate({ mcp, helpers }, folder) {
  const validated = await helpers.call(mcp.client, 'validate_project', { project_path: folder })
  assert.equal(validated.isError, undefined, `validate_project failed: ${JSON.stringify(validated)}`)
  const errors = validated.structuredContent.findings.filter((finding) => finding.severity === 'error')
  assert.deepEqual(errors, [], 'a third-party archetype demo must validate without an error')
  return { findings: validated.structuredContent.findings.length }
}

/** A Run Session of the Project: the package's Bobber moves Gem-1, and the frame is not blank. */
async function play({ mcp, helpers, chrome }, folder) {
  const { call, assertScreenshot } = helpers
  const start = await call(mcp.client, 'start_project', { project_path: folder, browser_executable_path: chrome.executablePath, timeout_ms: 30_000 })
  assert.equal(start.isError, undefined, `start_project failed: ${JSON.stringify(start)}`)
  assert.equal(start.structuredContent.assets?.failed, 0, 'no texture of the package may fail to load')
  try {
    await call(mcp.client, 'control_runtime', { project_path: folder, operation: 'step', frames: 15 })
    const inspected = await call(mcp.client, 'inspect_runtime', { project_path: folder, entity_names: ['Gem-1'], component_types: ['Bobber'] })
    const gem = inspected.structuredContent.snapshot.entities[0]
    assert.ok(gem, 'the Run Session must hold Gem-1')
    const y = gem.transform.position.y
    assert.ok(Math.abs(y - GEM_Y) > 0.01, `the package's Bobber must move Gem-1 off y = ${GEM_Y}: ${y}`)
    const shot = assertScreenshot(await call(mcp.client, 'capture_screenshot', { project_path: folder }), 'paused', { width: 640, height: 360 })
    return { gemY: y, screenshotBytes: shot.image.length }
  } finally {
    await call(mcp.client, 'stop_project', { project_path: folder })
  }
}

/** Loads the editor, which opens the served Project on its own (ADR 0048), answering the trust question yes; returns what it showed. */
async function openInEditor(page, cli) {
  await page.goto(cli.url)
  await page.locator('.ed-mode-chip', { hasText: 'folder via waica CLI' }).waitFor({ timeout: 60_000 })
  await page.getByRole('button', { name: /🎬 main/ }).first().click()
  await page.getByRole('button', { name: /Gem-1$/ }).first().click()
  await page.getByText('Bobs per second').first().waitFor({ timeout: 30_000 })
  return { inspectorShowsBobber: true }
}

/** Every browser check on one running CLI; page errors are returned, for the caller's policy. */
async function driveEditor({ chrome, playwright, renderLeg }, cli) {
  const browser = await playwright.chromium.launch({ executablePath: chrome.executablePath, headless: true, args: renderLeg?.chromeArgs ?? [] })
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
    const pageErrors = []
    const questions = []
    const offMachine = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    page.on('dialog', (dialog) => {
      questions.push(dialog.message())
      return dialog.accept()
    })
    page.on('request', (request) => {
      if (!/^(https?:\/\/(localhost|127\.0\.0\.1)[:/]|blob:|data:)/.test(request.url())) offMachine.push(request.url())
    })
    const consoleErrors = []
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })
    const shown = await openInEditor(page, cli).catch(async (error) => {
      const text = await page.locator('body').innerText().catch(() => '(no page text)')
      const seen = { questions, pageErrors, consoleErrors, offMachine, text: text.slice(0, 1500) }
      throw new Error(`${error.message}\nthe editor showed: ${JSON.stringify(seen, null, 2)}`, { cause: error })
    })
    assert.equal(questions.length, 1, `opening must ask once whether to trust the package: ${JSON.stringify(questions)}`)
    assert.match(questions[0], new RegExp(`${PACKAGE} 1\\.0\\.0, which waica does not ship`))
    assert.match(questions[0], /Its code runs inside the editor/)
    await page.reload()
    await page.locator('.ed-mode-chip', { hasText: 'folder via waica CLI' }).waitFor({ timeout: 60_000 })
    await page.getByRole('button', { name: /🎬 main/ }).first().waitFor({ timeout: 30_000 })
    assert.equal(questions.length, 1, 'a package trusted for this project must not be asked about again')
    assert.deepEqual(offMachine, [], 'the editor must fetch nothing from the network')
    return { ...shown, trustQuestions: questions.length, pageErrors }
  } finally {
    await browser.close()
  }
}

/** The whole third-party archetype leg; `helpers` and `mcp` are runtime-e2e.mjs's own. */
export async function runThirdPartyArchetypeLeg(context) {
  const startedAt = Date.now()
  const folder = await installFolder(context)
  const created = await createProject(context, folder)
  const validated = await validate(context, folder)
  const played = await play(context, folder)
  const cli = await startCli({ cliPath: context.cliPath, folder })
  try {
    const { pageErrors, ...editor } = await driveEditor(context, cli)
    const distinctErrors = [...new Set(pageErrors)]
    const report = { durationMs: Date.now() - startedAt, ...created, ...validated, ...played, editor, pageErrors: distinctErrors }
    // CI's Linux WebGPU loses its SwiftShader device (issues #151, #262): its page errors are only reported there, as the editor-fallback leg does.
    if (expectsBlankLighting(context.renderLeg?.backend)) return { thirdPartyArchetype: { ...report, expectedBlank: 'https://github.com/chichex/waica/issues/151' } }
    assert.deepEqual(distinctErrors, [], 'the editor must raise no page error')
    return { thirdPartyArchetype: report }
  } catch (error) {
    throw new Error(`${error.message}\nwaica ${FOLDER} output:\n${cli.output()}`, { cause: error })
  } finally {
    await cli.stop()
  }
}
