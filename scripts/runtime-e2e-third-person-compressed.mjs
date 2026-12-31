// Issues #477 and #483, ADR 0076 and ADR 0079: glbs compressed with Draco and
// with Meshopt, and with KTX2 textures, in the third-person leg. It opens the
// leg's Project in a page of its own, to read what the page asks for: the demo,
// with no compressed glb, must ask for no decoder. Then it loads a scene added
// for this check, with the engine's rig fixture plain, with Draco and with
// Meshopt side by side, and over them its panel with a PNG and with KTX2: the
// page must ask for every decoder, from the Project's own server, the rigs and
// the panels must show the same pixels as the plain ones, and the KTX2 textures
// must be compressed ones. Last, the panels again with the renderer saying that
// its GPU has no compressed format: decoded to plain textures, they show the
// same pixels.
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
const DECODERS = { draco: /DRACOLoader|draco_decoder|draco_wasm_wrapper/, meshopt: /meshopt_decoder/, ktx2: /KTX2Loader|basis_transcoder/ }

/** Each rig: its fixture and where it stands along x. */
const RIGS = { plain: { fixture: 'rig.glb', x: 0 }, draco: { fixture: 'rig-draco.glb', x: -1.5 }, meshopt: { fixture: 'rig-meshopt.glb', x: 1.5 } }
/** Each panel: its fixture and where it hangs along x, over the rigs. */
const PANELS = {
  plain: { fixture: 'panel.glb', x: -2 },
  etc1s: { fixture: 'panel-etc1s.glb', x: -0.7 },
  uastc: { fixture: 'panel-uastc.glb', x: 0.6 },
  'uastc-meshopt': { fixture: 'panel-uastc-meshopt.glb', x: 1.9 },
}
const PANEL_Y = 2.3
/** The two scenes, with the entities of each. A model loads once per file, so the second has copies of its own. */
const PANELS_SCENE = 'decoded-panels'
const RIG_SCENE = 'compressed-rigs'
const panelsIn = (scene) => Object.entries(PANELS).map(([kind, { fixture, x }]) => ({ name: `${scene}-panel-${kind}`, fixture, position: [x, PANEL_Y, 0] }))
const SCENES = {
  [RIG_SCENE]: [...Object.entries(RIGS).map(([name, { fixture, x }]) => ({ name: `${RIG_SCENE}-${name}`, fixture, position: [x, 0, 0] })), ...panelsIn(RIG_SCENE)],
  [PANELS_SCENE]: panelsIn(PANELS_SCENE),
}
const artOf = (name) => `src/art/${name}.glb`
/** Lit by the Ambient Light alone, so a rig is one flat color, and a panel four. */
const sceneOf = (models) => ({
  waicaScene: 3,
  render: { space: '3d', lighting: { ambient: { intensity: 1 } }, shadows: { quality: 'off' } },
  camera: { kind: 'perspective', position: [0, 1, 4], target: [0, 1, 0], fov: 45 },
  entities: models.map(({ name, position }) => ({ name, position, components: [{ type: 'Model', props: { src: artOf(name) } }] })),
})
/** Points of a rig from where it stands: three on it, one in the sky beside it. */
const ON_RIG = { body: [0, 1.35, 0.15], leftLeg: [0.175, 0.45, 0.12], rightLeg: [-0.175, 0.45, 0.12] }
const BESIDE = [0.45, 1.35, 0]
/** The middle of each quarter of a panel, 1 wide and 0.5 tall, each of its own color. */
const ON_PANEL = { topLeft: [-0.25, 0.125], topRight: [0.25, 0.125], bottomLeft: [-0.25, -0.125], bottomRight: [0.25, -0.125] }
/** The Game's clear color (template main.ts). */
const BACKGROUND = [0x1a, 0x1a, 0x2e]
const BACKGROUND_TOLERANCE = 4
/** The rigs stand at different angles to the camera, so their color may differ a little. */
const RIG_TOLERANCE = 12
/** What a compressed texture may lose of its color: up to 6 of 255 when decoded, and the format of the GPU rounds it again. */
const PANEL_TOLERANCE = 12
/** How far from the clear color a model must be, and a panel's colors from each other: a margin, not a tolerance. */
const MIN_APART = 40
/** three's RGBAFormat: a texture that is not compressed. */
const RGBA_FORMAT = 1023

/** Adds the models and their scenes to the Project, returning what removes them. */
async function addScenes(project) {
  const files = []
  for (const [scene, models] of Object.entries(SCENES)) {
    for (const { name, fixture } of models) {
      files.push(path.join(project, artOf(name)))
      await cp(path.join(FIXTURES, fixture), files.at(-1))
    }
    files.push(path.join(project, `src/scenes/${scene}.scene.json`))
    await writeFile(files.at(-1), `${JSON.stringify(sceneOf(models), null, 2)}\n`)
  }
  return () => Promise.all(files.map((file) => rm(file, { force: true })))
}

// The next four run in the page, serialized by Playwright.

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

/** What the texture of each entity's model is. */
function texturesInPage(names) {
  return Object.fromEntries(names.map((name) => {
    let map = null
    globalThis.__waica.game.find(name).node.traverse((object) => {
      map = object.material?.map ?? map
    })
    return [name, map && { compressed: map.isCompressedTexture === true, format: map.format, width: map.image.width, height: map.image.height }]
  }))
}

/** Makes the Game's renderer answer, from now on, that its GPU has no compressed texture format. */
function hideFormats() {
  const { renderer } = globalThis.__waica.game
  const hasFeature = renderer.hasFeature.bind(renderer)
  renderer.hasFeature = (name) => !name.startsWith('texture-compression-') && hasFeature(name)
}

const rigPoints = Object.fromEntries(Object.entries(RIGS).flatMap(([name, { x }]) =>
  Object.entries({ ...ON_RIG, beside: BESIDE }).map(([point, [dx, y, z]]) => [`${name}-${point}`, [x + dx, y, z]])))
const panelPoints = Object.fromEntries(Object.entries(PANELS).flatMap(([kind, { x }]) =>
  Object.entries(ON_PANEL).map(([point, [dx, dy]]) => [`panel-${kind}-${point}`, [x + dx, PANEL_Y + dy, 0]])))

/** The compressed rigs are drawn where and as the plain one is. */
function assertRigs(samples) {
  const detail = JSON.stringify(samples)
  for (const name of Object.keys(RIGS)) {
    assert.ok(maxChannelDifference(samples[`${name}-beside`], BACKGROUND) <= BACKGROUND_TOLERANCE, `beside the ${name} rig the frame must show the clear color; ${detail}`)
    for (const point of Object.keys(ON_RIG)) {
      const plain = samples[`plain-${point}`]
      assert.ok(maxChannelDifference(plain, BACKGROUND) >= MIN_APART, `the plain rig must be drawn at its ${point}; ${detail}`)
      assert.ok(maxChannelDifference(samples[`${name}-${point}`], plain) <= RIG_TOLERANCE, `the ${name} rig must be drawn at its ${point} as the plain one is; ${detail}`)
    }
  }
}

/** The panels with KTX2 show, quarter by quarter, the colors of the plain one, which are four. */
function assertPanels(samples, how) {
  const detail = `${how}; ${JSON.stringify(samples)}`
  const colors = Object.keys(ON_PANEL).map((point) => samples[`panel-plain-${point}`])
  for (const [index, color] of colors.entries()) {
    for (const other of [BACKGROUND, ...colors.slice(index + 1)]) assert.ok(maxChannelDifference(color, other) >= MIN_APART, `the plain panel must show four colors over the clear one; ${detail}`)
  }
  for (const kind of Object.keys(PANELS)) {
    for (const [index, point] of Object.keys(ON_PANEL).entries()) {
      assert.ok(maxChannelDifference(samples[`panel-${kind}-${point}`], colors[index]) <= PANEL_TOLERANCE, `the ${kind} panel must have the ${point} color of the plain one; ${detail}`)
    }
  }
}

/** The KTX2 textures of a scene have the plain one's size and are, or are not, in a compressed format. */
function assertTextures(textures, scene, compressed) {
  const detail = JSON.stringify(textures)
  const { width, height } = textures[`${scene}-panel-plain`]
  for (const kind of Object.keys(PANELS).filter((name) => name !== 'plain')) {
    const texture = textures[`${scene}-panel-${kind}`]
    assert.deepEqual([texture?.width, texture?.height], [width, height], `the ${kind} texture must have the size of the plain one; ${detail}`)
    assert.equal(texture.compressed && texture.format !== RGBA_FORMAT, compressed, `the ${kind} texture must ${compressed ? '' : 'not '}be in a compressed format; ${detail}`)
  }
}

/** The urls among `requests` of each decoder. */
const decodersAmong = (requests) => Object.fromEntries(Object.entries(DECODERS).map(([name, pattern]) => [name, requests.filter((url) => pattern.test(url))]))

/** Every decoder was asked for, and to the game's own server at `url`. */
function assertDecoders(requests, url) {
  const decoders = decodersAmong(requests)
  for (const [name, asked] of Object.entries(decoders)) {
    assert.ok(asked.length > 0, `a glb compressed with ${name} must ask for its decoder; ${JSON.stringify(requests)}`)
    assert.ok(asked.every((each) => each.startsWith(url)), `the ${name} decoder must come from the game's own server; ${JSON.stringify(asked)}`)
  }
  return decoders
}

/** Shows a scene and gives the color of the frame at each point, and its panels' textures. */
async function drawScene({ page, inspector, keep, scene, points }) {
  const status = await page.evaluate(showScene, scene)
  assert.deepEqual({ pending: status.pending, failed: status.failed }, { pending: 0, failed: 0 }, `the models of ${scene} must load; ${JSON.stringify(status)}`)
  const image = (await page.screenshot()).toString('base64')
  await keep(scene, image)
  const samples = await inspector.evaluate(samplesInPage, { base64: image, points: await page.evaluate(pointsInPage, points) })
  const textures = await page.evaluate(texturesInPage, panelsIn(scene).map(({ name }) => name))
  return { samples, textures }
}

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
    assert.deepEqual(decodersAmong(requests), { draco: [], meshopt: [], ktx2: [] }, 'a game that draws no compressed glb must ask for no decoder')

    const compressed = await drawScene({ page, inspector, keep, scene: RIG_SCENE, points: { ...rigPoints, ...panelPoints } })
    const decoders = assertDecoders(requests, url)
    assertRigs(compressed.samples)
    assertPanels(compressed.samples, 'compressed on the GPU')
    assertTextures(compressed.textures, RIG_SCENE, true)

    await page.evaluate(hideFormats)
    const decoded = await drawScene({ page, inspector, keep, scene: PANELS_SCENE, points: panelPoints })
    assertPanels(decoded.samples, 'decoded to plain textures')
    assertTextures(decoded.textures, PANELS_SCENE, false)
    assert.deepEqual(pageErrors, [], 'the page must raise no error')
    return { decoders, compressed, decoded }
  } finally {
    await browser.close()
  }
}

/** The whole check, on the third-person leg's own Project, whose files it leaves as they were. */
export async function exerciseCompressed({ project, viteBin, ...context }) {
  const restores = [await rewriteScene(project, SCENE, quietYard)]
  try {
    restores.push(await exposeGame(project))
    restores.push(await addScenes(project))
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
