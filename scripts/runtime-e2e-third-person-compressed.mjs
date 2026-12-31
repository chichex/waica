// Issue #477, ADR 0076: glbs compressed with Draco and with Meshopt, in the
// third-person leg. It opens the leg's Project in a page of its own, to read
// what the page asks for: the demo, with no compressed glb, must ask for no
// decoder. Then it loads a scene added for this check, with the engine's rig
// fixture plain, with Draco and with Meshopt side by side: the page must ask
// for both decoders, from the Project's own server, and the three rigs must
// show the same pixels.
import assert from 'node:assert/strict'
import { cp, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { serveProject } from './runtime-e2e-asset-prepare.mjs'
import { maxChannelDifference, rewriteScene, samplesInPage } from './runtime-e2e-lighting.mjs'
import { exposeGame, quietYard } from './runtime-e2e-third-person-interpolation.mjs'
import { SCENE } from './runtime-e2e-third-person-play.mjs'

const FIXTURES = fileURLToPath(new URL('../packages/engine/fixtures/', import.meta.url))
const VIEWPORT = { width: 640, height: 360 }
const TIMEOUT_MS = 60_000
/** What each decoder's requests are called, in a dev server and in a build. */
const DECODERS = { draco: /DRACOLoader|draco_decoder|draco_wasm_wrapper/, meshopt: /meshopt_decoder/ }

/** Each rig: its fixture and where it stands along x. */
const RIGS = { plain: { fixture: 'rig.glb', x: 0 }, draco: { fixture: 'rig-draco.glb', x: -1.5 }, meshopt: { fixture: 'rig-meshopt.glb', x: 1.5 } }
const RIG_SCENE = 'compressed-rigs'
const artOf = (name) => `src/art/compressed-${name}.glb`
/** Lit by the Ambient Light alone, so a rig is one flat color. */
const RIG_SCENE_JSON = {
  waicaScene: 3,
  render: { space: '3d', lighting: { ambient: { intensity: 1 } }, shadows: { quality: 'off' } },
  camera: { kind: 'perspective', position: [0, 1, 4], target: [0, 1, 0], fov: 45 },
  entities: Object.entries(RIGS).map(([name, { x }]) => ({ name, position: [x, 0, 0], components: [{ type: 'Model', props: { src: artOf(name) } }] })),
}
/** Points of a rig from where it stands: three on it, one in the sky beside it. */
const ON_RIG = { body: [0, 1.35, 0.15], leftLeg: [0.175, 0.45, 0.12], rightLeg: [-0.175, 0.45, 0.12] }
const BESIDE = [0.45, 1.35, 0]
/** The Game's clear color (template main.ts). */
const BACKGROUND = [0x1a, 0x1a, 0x2e]
const BACKGROUND_TOLERANCE = 4
/** The rigs stand at different angles to the camera, so their color may differ a little. */
const RIG_TOLERANCE = 12
/** How far from the clear color a rig must be: a margin, not a tolerance. */
const MIN_OVER_BACKGROUND = 40

/** Adds the rigs and their scene to the Project, returning what removes them. */
async function addRigs(project) {
  const files = [...Object.keys(RIGS).map(artOf), `src/scenes/${RIG_SCENE}.scene.json`].map((file) => path.join(project, file))
  for (const [name, { fixture }] of Object.entries(RIGS)) await cp(path.join(FIXTURES, fixture), path.join(project, artOf(name)))
  await writeFile(files.at(-1), `${JSON.stringify(RIG_SCENE_JSON, null, 2)}\n`)
  return () => Promise.all(files.map((file) => rm(file, { force: true })))
}

// The next two run in the page, serialized by Playwright.

/** Shows the scene and waits until its files settled and it was drawn. */
async function showScene(scene) {
  const { game } = globalThis.__waica
  game.loadSceneByName(scene)
  await game.assets.ready()
  for (let frame = 0; frame < 3; frame += 1) await new Promise((resolve) => globalThis.requestAnimationFrame(resolve))
  return game.assets.status
}

/** Where each world point is drawn, in px of the page. */
function pointsInPage(points) {
  const { left, top } = globalThis.document.querySelector('#game').getBoundingClientRect()
  return Object.fromEntries(Object.entries(points).map(([name, [x, y, z]]) => {
    const at = globalThis.__waica.game.worldToScreen({ x, y, z })
    return [name, { x: Math.round(left + at.x), y: Math.round(top + at.y) }]
  }))
}

const worldPoints = Object.fromEntries(Object.entries(RIGS).flatMap(([name, { x }]) =>
  Object.entries({ ...ON_RIG, beside: BESIDE }).map(([point, [dx, y, z]]) => [`${name}-${point}`, [x + dx, y, z]])))

/** The compressed rigs are drawn where and as the plain one is. */
function assertRigs(samples) {
  const detail = JSON.stringify(samples)
  for (const name of Object.keys(RIGS)) {
    assert.ok(maxChannelDifference(samples[`${name}-beside`], BACKGROUND) <= BACKGROUND_TOLERANCE, `beside the ${name} rig the frame must show the clear color; ${detail}`)
    for (const point of Object.keys(ON_RIG)) {
      const plain = samples[`plain-${point}`]
      assert.ok(maxChannelDifference(plain, BACKGROUND) >= MIN_OVER_BACKGROUND, `the plain rig must be drawn at its ${point}; ${detail}`)
      assert.ok(maxChannelDifference(samples[`${name}-${point}`], plain) <= RIG_TOLERANCE, `the ${name} rig must be drawn at its ${point} as the plain one is; ${detail}`)
    }
  }
}

/** The urls among `requests` of each decoder. */
const decodersAmong = (requests) => Object.fromEntries(Object.entries(DECODERS).map(([name, pattern]) => [name, requests.filter((url) => pattern.test(url))]))

async function drawInBrowser({ playwright, chrome, renderLeg, inspector, keep, url }) {
  const browser = await playwright.chromium.launch({ executablePath: chrome.executablePath, headless: true, args: renderLeg?.chromeArgs ?? [] })
  try {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 })
    const [requests, pageErrors] = [[], []]
    page.on('request', (request) => requests.push(request.url()))
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    await page.goto(url)
    await page.waitForFunction(() => globalThis.__waica?.game.time.now > 0, null, { timeout: TIMEOUT_MS })
    assert.ok(requests.some((asked) => asked.includes('knight')), `the demo's own glbs must be among what the page asked for; ${JSON.stringify(requests)}`)
    assert.deepEqual(decodersAmong(requests), { draco: [], meshopt: [] }, 'a game that draws no compressed glb must ask for no decoder')

    const status = await page.evaluate(showScene, RIG_SCENE)
    assert.deepEqual({ pending: status.pending, failed: status.failed }, { pending: 0, failed: 0 }, `the compressed rigs must load; ${JSON.stringify(status)}`)
    const decoders = decodersAmong(requests)
    for (const [name, asked] of Object.entries(decoders)) {
      assert.ok(asked.length > 0, `a glb compressed with ${name} must ask for its decoder; ${JSON.stringify(requests)}`)
      assert.ok(asked.every((each) => each.startsWith(url)), `the ${name} decoder must come from the game's own server; ${JSON.stringify(asked)}`)
    }
    const image = (await page.screenshot()).toString('base64')
    await keep('compressed-rigs', image)
    const samples = await inspector.evaluate(samplesInPage, { base64: image, points: await page.evaluate(pointsInPage, worldPoints) })
    assertRigs(samples)
    assert.deepEqual(pageErrors, [], 'the page must raise no error')
    return { decoders, samples }
  } finally {
    await browser.close()
  }
}

/** The whole check, on the third-person leg's own Project, whose files it leaves as they were. */
export async function exerciseCompressed({ project, viteBin, ...context }) {
  const restores = [await rewriteScene(project, SCENE, quietYard)]
  try {
    restores.push(await exposeGame(project))
    restores.push(await addRigs(project))
    const server = await serveProject(project, viteBin)
    try {
      return await drawInBrowser({ ...context, url: server.resolvedUrls.local[0] })
    } finally {
      await server.close()
    }
  } finally {
    for (const restore of restores) await restore()
  }
}
