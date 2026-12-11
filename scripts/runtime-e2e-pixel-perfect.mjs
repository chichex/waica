// Issue #287 (ADR 0040): the platformer demo, pixel-perfect under a fixed
// 320×180 resolution, drawn through a real Render Backend onto a 700×400
// page. The frame must sit at the largest whole scale that fits (2, so
// 640×360 at (30, 20)), every Frame Pixel a 2×2 square of one color, while
// the simulated camera follows the running player smoothly and the drawn one
// lands on whole Frame Pixels. The same scene without the switch is the
// control: its frame is not made of 2×2 squares, so the check can tell them
// apart.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expectsBlankLighting } from './runtime-e2e-lighting.mjs'

const RESOLUTION = { width: 320, height: 180 }
const PAGE = { width: 700, height: 400 }
/** Simulation Steps run right before the capture: enough for the camera to leave its start. */
const FRAMES = 40

/** The whole-scale rect of the frame on the page, as `wholeScaleViewport` places it at device pixel ratio 1. */
export function wholeScaleRect(page, resolution) {
  const scale = Math.floor(Math.min(page.width / resolution.width, page.height / resolution.height))
  const width = resolution.width * scale
  const height = resolution.height * scale
  return { scale, x: Math.floor((page.width - width) / 2), y: Math.floor((page.height - height) / 2), width, height }
}

/** Whether a world coordinate lies on whole multiples of the Frame Pixel (the view spans an even number of them). */
export function onFramePixelGrid(value, pixel) {
  const pixels = value / pixel
  return Math.abs(pixels - Math.round(pixels)) < 1e-6
}

// Runs in the page, serialized by page.evaluate: how many scale×scale blocks of the rect hold more than one color,
// how many colors the rect shows and how many the letterbox around it shows.
export async function blocksInPage({ base64, rect }) {
  const { data, width, height } = await globalThis.decodePng(base64)
  const color = (x, y) => {
    const at = (y * width + x) * 4
    return ((data[at] * 256 + data[at + 1]) * 256 + data[at + 2]) * 256 + data[at + 3]
  }
  const inside = (x, y) => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height
  const uneven = (bx, by) => {
    const first = color(bx, by)
    for (let i = 1; i < rect.scale * rect.scale; i++) {
      if (color(bx + (i % rect.scale), by + Math.floor(i / rect.scale)) !== first) return true
    }
    return false
  }
  let blocks = 0
  let unevenBlocks = 0
  const colors = new Set()
  const margin = new Set()
  for (let i = 0; i < width * height; i++) {
    const x = i % width
    const y = Math.floor(i / width)
    if (!inside(x, y)) margin.add(color(x, y))
    else if ((x - rect.x) % rect.scale === 0 && (y - rect.y) % rect.scale === 0) {
      blocks++
      colors.add(color(x, y))
      if (uneven(x, y)) unevenBlocks++
    }
  }
  return { width, height, blocks, unevenBlocks, colors: colors.size, marginColors: margin.size }
}

/** The demo's main scene without its HUD (HTML over the frame), pixel-perfect or not, under a fixed 320×180 resolution. */
async function prepare(project, pixelPerfect) {
  const gameFile = path.join(project, 'src/game.json')
  const game = JSON.parse(await readFile(gameFile, 'utf8'))
  game.resolution = { mode: 'fixed', ...RESOLUTION }
  await writeFile(gameFile, `${JSON.stringify(game, null, 2)}\n`)
  const sceneFile = path.join(project, 'src/scenes/main.scene.json')
  const scene = JSON.parse(await readFile(sceneFile, 'utf8'))
  scene.ui = []
  scene.render = pixelPerfect ? { ...scene.render, pixelPerfect: true } : { ...scene.render, pixelPerfect: undefined }
  await writeFile(sceneFile, `${JSON.stringify(scene, null, 2)}\n`)
}

/** Starts the Project on the 700×400 page, runs the player right for FRAMES steps and returns its view and screenshot. */
async function capture({ helpers, client, project, chrome }) {
  const { call, assertScreenshot, assertUrlClosed } = helpers
  const start = await call(client, 'start_project', {
    project_path: project, browser_executable_path: chrome.executablePath, viewport: PAGE, timeout_ms: 15_000,
  })
  assert.equal(start.isError, undefined, `pixel-perfect start_project failed: ${JSON.stringify(start)}`)
  assert.equal(start.structuredContent.assets?.failed, 0, 'no demo texture may fail to load')
  await call(client, 'control_runtime', { project_path: project, operation: 'hold', action: 'right' })
  await call(client, 'control_runtime', { project_path: project, operation: 'step', frames: FRAMES })
  const inspected = await call(client, 'inspect_runtime', { project_path: project, entity_names: ['Player'] })
  const shot = assertScreenshot(await call(client, 'capture_screenshot', { project_path: project }), 'paused', PAGE)
  const stopped = await call(client, 'stop_project', { project_path: project })
  assert.equal(stopped.structuredContent.stopped, true)
  await assertUrlClosed(start.structuredContent.url)
  return { view: inspected.structuredContent.snapshot.view, image: shot.image }
}

/** The drawn camera: on whole Frame Pixels, within half of one of the smooth simulated camera, which has moved. */
function assertDrawnView(view) {
  assert.equal(view.kind, 'orthographic')
  const pixel = view.zoom / RESOLUTION.height
  assert.ok(Array.isArray(view.drawn), `a pixel-perfect view must report drawn; got ${JSON.stringify(view)}`)
  assert.notEqual(view.position[0], 0, 'the camera must have followed the running player')
  for (const axis of [0, 1]) {
    assert.ok(onFramePixelGrid(view.drawn[axis], pixel), `drawn[${axis}] must be on whole Frame Pixels; ${JSON.stringify(view)}`)
    assert.ok(Math.abs(view.drawn[axis] - view.position[axis]) <= pixel / 2 + 1e-9, `drawn[${axis}] must be within half a Frame Pixel of position; ${JSON.stringify(view)}`)
  }
  return { position: view.position, drawn: view.drawn, framePixel: pixel }
}

/** The whole leg; `helpers` are runtime-e2e.mjs's own. */
export async function runPixelPerfectLeg({ client, root, parent, chrome, viteBin, engineRoot, playwright, label, helpers, renderBackend }) {
  const project = await helpers.makeDemoProject({
    client, root, parent, viteBin, engineRoot, archetype: 'platformer', name: 'waica-pixel-perfect',
  })
  const rect = wholeScaleRect(PAGE, RESOLUTION)
  const inspector = await helpers.openPngInspector(playwright, chrome.executablePath)
  try {
    await prepare(project, true)
    const crisp = await capture({ helpers, client, project, chrome })
    await helpers.keepScreenshot(`${label}-platformer-pixel-perfect-f${FRAMES}.png`, crisp.image)
    await prepare(project, false)
    const smooth = await capture({ helpers, client, project, chrome })
    await helpers.keepScreenshot(`${label}-platformer-smooth-f${FRAMES}.png`, smooth.image)
    const view = assertDrawnView(crisp.view)
    assert.equal(smooth.view.drawn, undefined, 'a scene that is not pixel-perfect reports no drawn center')
    const frame = await inspector.evaluate(blocksInPage, { base64: crisp.image, rect })
    const control = await inspector.evaluate(blocksInPage, { base64: smooth.image, rect })
    return { pixelPerfect: assertFrames({ frame, control, rect, view, renderBackend }) }
  } finally {
    await inspector.close()
  }
}

/**
 * The pixel-perfect frame is made of whole 2×2 Frame Pixels inside a one-color letterbox; the control is not.
 * On CI's Linux WebGPU a frame can come out blank (issue #151, as the lighting leg's Post Effect frames do): there a
 * blank frame or control passes, reported, and the checks a blank page still meets hold.
 */
export function assertFrames({ frame, control, rect, view, renderBackend }) {
  const detail = JSON.stringify({ rect, frame, control })
  assert.equal(frame.unevenBlocks, 0, `every Frame Pixel must be one ${rect.scale}×${rect.scale} square of the page; ${detail}`)
  assert.equal(frame.marginColors, 1, `the letterbox around the whole-scale frame must be one color; ${detail}`)
  const blank = { frame: frame.colors === 1, control: control.colors === 1 }
  const blankAllowed = expectsBlankLighting(renderBackend)
  if (!(blank.control && blankAllowed)) {
    assert.ok(control.unevenBlocks > 0, `the control (not pixel-perfect) must not be made of whole Frame Pixels, or the check proves nothing; ${detail}`)
  }
  if (!(blank.frame && blankAllowed)) {
    assert.ok(frame.colors > 1, `the pixel-perfect frame must show the scene, not one flat color; ${detail}`)
  }
  const expectedBlank = blank.frame || blank.control ? { expectedBlank: 'https://github.com/chichex/waica/issues/151', blank } : {}
  return { rect, view, frame, control, ...expectedBlank }
}
