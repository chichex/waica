// Issue #447: the Environment Light of a 3D scene through a real Render Backend,
// in the third-person group. A generated Project whose main scene is replaced by
// a throwaway component's four spheres, with no light but a dim Ambient Light: a
// metal one, which only an environment reaches, and a Lambert, a Phong and an
// unlit one, which no environment may change. One frame is captured without the
// block, with the neutral environment at half and at full intensity, and with an
// image of the Project.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { brightness, maxChannelDifference, rewriteScene, samplesInPage } from './runtime-e2e-lighting.mjs'
import { SCENE } from './runtime-e2e-third-person-play.mjs'

const CANVAS = { width: 640, height: 360 }
const CAMERA = { kind: 'perspective', position: [0, 0, 8], target: [0, 0, 0], fov: 50 }
/** Where each sphere stands along x. */
const SPHERES = { metal: -4, lambert: -1, phong: 1.5, unlit: 4 }
const RADIUS = 0.9
const PIXELS_PER_UNIT = CANVAS.height / (2 * CAMERA.position[2] * Math.tan((CAMERA.fov * Math.PI) / 360))
const columnOf = (x) => Math.round(CANVAS.width / 2 + x * PIXELS_PER_UNIT)
/** The centre of each sphere, and the clear color over them. */
const POINTS = {
  ...Object.fromEntries(Object.entries(SPHERES).map(([name, x]) => [name, { x: columnOf(x), y: CANVAS.height / 2 }])),
  sky: { x: CANVAS.width / 2, y: 40 },
}
/** Between the metal sphere and the others: from here on an environment changes no pixel. */
const REST = columnOf((SPHERES.metal + SPHERES.lambert) / 2)

const GREEN = 'src/art/environment-green.png'

const PROBE = `import { Component, THREE } from '@waica/engine'

export class EnvironmentProbe extends Component {
  static componentName = 'EnvironmentProbe'
  onReady() {
    const materials = {
      metal: new THREE.MeshStandardMaterial({ color: 0x808080, metalness: 1, roughness: 0.3 }),
      lambert: new THREE.MeshLambertMaterial({ color: 0xc08040 }),
      phong: new THREE.MeshPhongMaterial({ color: 0x4080c0 }),
      unlit: new THREE.MeshBasicMaterial({ color: 0x40c080 }),
    }
    for (const [name, x] of Object.entries(${JSON.stringify(SPHERES)})) {
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(${RADIUS}, 48, 32), materials[name])
      sphere.position.x = x
      this.entity.node.add(sphere)
    }
  }
}
`

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

/** A 64x32 RGB PNG of one color. */
function solidPng(rgb) {
  const [width, height] = [64, 32]
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  // Eight bits per channel, truecolor.
  header.set([8, 2], 8)
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: width }, () => Buffer.from(rgb))])
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([signature, pngChunk('IHDR', header), pngChunk('IDAT', pixels), pngChunk('IEND', Buffer.alloc(0))])
}

/** Writes the probe and the image into the Project. */
async function prepare(project) {
  await mkdir(path.join(project, 'src/components'), { recursive: true })
  await writeFile(path.join(project, 'src/components/environment-probe.ts'), PROBE)
  await mkdir(path.join(project, 'src/art'), { recursive: true })
  await writeFile(path.join(project, GREEN), solidPng([0, 255, 0]))
}

/** The main scene as the probe alone, with this environment; undefined declares none. */
const probeScene = (environment) => (scene) => {
  scene.render = { space: '3d', lighting: { ambient: { intensity: 0.4 }, ...(environment ? { environment } : {}) } }
  scene.camera = CAMERA
  scene.entities = [{ name: 'Probe', components: [{ type: 'EnvironmentProbe' }] }]
  scene.ui = []
}

/** One frame of the probe with this environment, in a Run Session of its own. */
async function capture({ helpers, client, project, chrome, inspector, label }, name, environment) {
  const { call, assertScreenshot, assertUrlClosed, keepScreenshot } = helpers
  const restore = await rewriteScene(project, SCENE, probeScene(environment))
  try {
    const start = await call(client, 'start_project', { project_path: project, browser_executable_path: chrome.executablePath, timeout_ms: 30_000 })
    assert.equal(start.isError, undefined, `start_project failed: ${JSON.stringify(start)}`)
    try {
      assert.equal(start.structuredContent.assets?.failed, 0, `every asset must load; ${JSON.stringify(start.structuredContent.assets)}`)
      await call(client, 'control_runtime', { project_path: project, operation: 'step', frames: 1 })
      const { image } = assertScreenshot(await call(client, 'capture_screenshot', { project_path: project }), 'paused', CANVAS)
      await keepScreenshot(`${label}-third-person-environment-${name}.png`, image)
      const inspected = await call(client, 'inspect_runtime', { project_path: project })
      const samples = await inspector.evaluate(samplesInPage, { base64: image, points: POINTS })
      return { image, samples, environment: inspected.structuredContent.snapshot.lighting.environment }
    } finally {
      await call(client, 'stop_project', { project_path: project })
      await assertUrlClosed(start.structuredContent.url)
    }
  } finally {
    await restore()
  }
}

// Runs in the page, serialized by page.evaluate: the pixels from column `from` on that differ between two frames.
async function differingFrom({ left, right, from }) {
  const a = await globalThis.decodePng(left)
  const b = await globalThis.decodePng(right)
  let differing = 0
  for (let index = 0; index < a.data.length; index += 4) {
    if ((index / 4) % a.width < from) continue
    if ([0, 1, 2].some((channel) => a.data[index + channel] !== b.data[index + channel])) differing += 1
  }
  return differing
}

/** The most any channel of the metal may show without an environment: the Ambient Light does not light a full metal, so it is black (0, 0, 0 on both Render Backends). */
const MAX_UNLIT_METAL = 2
/** How much brighter, over the three channels, each step must leave the metal: a margin, not a tolerance. */
const MIN_GAIN = 15
/** The metal reflecting the green image: at least this green, and at most this much of anything else. */
const GREEN_REFLECTED = { min: 60, others: 10 }

function assertReflections({ off, half, full, image }) {
  const samples = { off: off.samples, half: half.samples, full: full.samples, image: image.samples }
  const detail = JSON.stringify(samples)
  for (const name of ['lambert', 'phong', 'unlit']) {
    assert.ok(maxChannelDifference(off.samples[name], off.samples.sky) >= 20, `the ${name} sphere must be drawn over the background; ${detail}`)
  }
  assert.ok(Math.max(...off.samples.metal.slice(0, 3)) <= MAX_UNLIT_METAL, `without the block nothing may light the metal; ${detail}`)
  const gains = {
    half: brightness(half.samples.metal) - brightness(off.samples.metal),
    full: brightness(full.samples.metal) - brightness(half.samples.metal),
  }
  assert.ok(gains.half >= MIN_GAIN, `the neutral environment must brighten a metal no light reaches; ${detail}`)
  assert.ok(gains.full >= MIN_GAIN, `twice the intensity must brighten it more; ${detail}`)
  const [r, g, b] = image.samples.metal
  assert.ok(g >= GREEN_REFLECTED.min && Math.max(r, b) <= GREEN_REFLECTED.others, `the metal must reflect the image's green; ${detail}`)
  return { gains, samples }
}

async function assertFrames(context) {
  const off = await capture(context, 'off', undefined)
  const half = await capture(context, 'neutral-half', { intensity: 0.5 })
  const full = await capture(context, 'neutral', {})
  const image = await capture(context, 'image', { image: GREEN })
  assert.equal(off.environment, null, 'a scene without the block has no environment')
  assert.deepEqual(half.environment, { image: null, intensity: 0.5 })
  assert.deepEqual(full.environment, { image: null, intensity: 1 })
  assert.equal(image.environment.intensity, 1)
  assert.match(image.environment.image, /environment-green/)
  const measured = assertReflections({ off, half, full, image })
  for (const [name, frame] of Object.entries({ half, full, image })) {
    const differing = await context.inspector.evaluate(differingFrom, { left: off.image, right: frame.image, from: REST })
    assert.equal(differing, 0, `an environment (${name}) must change no Lambert, Phong or unlit pixel; ${JSON.stringify(measured.samples)}`)
  }
  return measured
}

/** The whole leg; `helpers` are runtime-e2e.mjs's own. */
export async function runThirdPersonEnvironmentLeg({ client, root, parent, chrome, viteBin, engineRoot, playwright, label, helpers }) {
  const project = await helpers.makeDemoProject({ client, root, parent, viteBin, engineRoot, archetype: 'third-person', name: 'waica-third-person-environment' })
  await prepare(project)
  const inspector = await helpers.openPngInspector(playwright, chrome.executablePath)
  try {
    return { thirdPersonEnvironment: await assertFrames({ helpers, client, project, chrome, inspector, label }) }
  } finally {
    await inspector.close()
  }
}
