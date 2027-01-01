// Issue #78 (CA-8, CA-15): the isometric demo's dungeon, drawn through a real
// Render Backend. Each variant is its own paused Run Session of one generated
// demo Project, stepped to the same frame and screenshotted; the decoded RGBA
// is sampled at logical points projected to the screen.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** The frame every variant is captured at, as the Sprite Batch parity leg does. */
const FRAME = 13
/**
 * Per-channel tolerance for "behind every wall matches the ambient-only
 * value": both frames draw the same Ambient Light there, so any difference is
 * the light-map's 8-bit accumulation (inference 14). Measured values are
 * printed with the leg's result.
 */
const SHADOW_TOLERANCE = 2
/**
 * How much the vignette must darken the floor's left tip (about 0.6 of the
 * way to a corner, past the dungeon's radius of 0.35) on a fully lit frame,
 * summed over RGB: a margin, not a tolerance.
 */
const VIGNETTE_MIN_DARKENING = 30
/** Per-channel tolerance for a pixel the Post Effects' pass drew against its prediction: the canvas rounds to 8 bits on both sides. */
export const POST_TOLERANCE = 2
/** Every Post Effect of a 2D scene at once (issue #434), none of them neutral. */
const STACKED_POST = { exposure: 2, colorGrade: { contrast: 0.8 }, vignette: { intensity: 0.45, radius: 0.35 }, gamma: 1.5 }

// The dungeon's fixed camera (packages/archetype-isometric/src/dungeon.ts):
// centred on render (0, -5), 12 units tall, on the demo's 640x360 canvas.
const CAMERA = { x: 0, y: -5, zoom: 12 }
const CANVAS = { width: 640, height: 360 }

/** A logical dungeon point as the screenshot pixel it lands on. */
export function dungeonPixel(lx, ly) {
  const scale = CANVAS.height / CAMERA.zoom
  const rx = lx - ly
  const ry = -(lx + ly) / 2
  return {
    x: Math.round(CANVAS.width / 2 + (rx - CAMERA.x) * scale),
    y: Math.round(CANVAS.height / 2 - (ry - CAMERA.y) * scale),
  }
}

/** Points of the shipped dungeon: lit between the torches, walled off from both, a flame, a corner and the centre. */
export const DUNGEON_SAMPLES = {
  lit: dungeonPixel(3.5, 4.5),
  // In the chamber, within Torch-2's radius 3, behind wall cell (5, 4) from both torches.
  shadowed: dungeonPixel(6.1, 4.5),
  // Torch-1 at (3.5, 3.5): texel (16, 13) of its 32×32 frame is flame in all six
  // frames (ATTRIBUTION.md); the frame's bottom sits 2/32 below the base.
  flame: (() => {
    const base = dungeonPixel(3.5, 3.5)
    const above = (32 - 13.5) / 32 - 2 / 32
    return { x: base.x, y: Math.floor(base.y - above * (CANVAS.height / CAMERA.zoom)) }
  })(),
  // The floor diamond's left tip, logical (0.5, 9.5): a wall tile, well lit at ambient 1.
  edge: dungeonPixel(0.5, 9.5),
  centre: { x: CANVAS.width / 2, y: CANVAS.height / 2 },
}

// Runs in the page, serialized by page.evaluate.
export async function samplesInPage({ base64, points }) {
  const { data, width } = await globalThis.decodePng(base64)
  return Object.fromEntries(Object.entries(points).map(([name, { x, y }]) => {
    const index = (y * width + x) * 4
    return [name, [data[index], data[index + 1], data[index + 2], data[index + 3]]]
  }))
}

// Runs in the page: pixels of `left` that differ from `right` where `right`'s
// 3x3 neighbourhood is flat (no edge), so edge antialiasing cannot count.
async function compareInteriorInPage({ left, right }) {
  const a = await globalThis.decodePng(left)
  const b = await globalThis.decodePng(right)
  // Whether pixel `i` of `one` and pixel `j` of `other` have the same RGB.
  const rgbEqual = (one, other, [i, j]) => one[i] === other[j] && one[i + 1] === other[j + 1] && one[i + 2] === other[j + 2]
  const flatAt = (x, y) => {
    const centre = (y * b.width + x) * 4
    const neighbours = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => ((y + dy) * b.width + x + dx) * 4))
    return neighbours.every((index) => rgbEqual(b.data, b.data, [centre, index]))
  }
  const result = { interior: 0, differing: 0, first: null }
  for (let y = 1; y < b.height - 1; y += 1) {
    for (let x = 1; x < b.width - 1; x += 1) {
      if (!flatAt(x, y)) continue
      result.interior += 1
      const i = (y * b.width + x) * 4
      if (rgbEqual(a.data, b.data, [i, i])) continue
      result.differing += 1
      result.first ??= { x, y, left: [...a.data.subarray(i, i + 4)], right: [...b.data.subarray(i, i + 4)] }
    }
  }
  return result
}

/** Whether every sample is opaque white: a frame that drew nothing over the white page. */
const blankSamples = (samples) => Object.values(samples).every((pixel) => pixel[0] === 255 && pixel[1] === 255 && pixel[2] === 255)

export const brightness = (pixel) => pixel[0] + pixel[1] + pixel[2]
export const maxChannelDifference = (a, b) => Math.max(...[0, 1, 2].map((channel) => Math.abs(a[channel] - b[channel])))

const unitRange = (value) => Math.min(1, Math.max(0, value))
const toLinear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
const toSrgb = (value) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)

/**
 * The pixel `render.post` makes of the frame's `pixel` at `point`, in the order the engine applies it (issue #434):
 * exposure on linear light, contrast, vignette, and gamma last.
 */
export function predictedPost(pixel, { x, y }, { exposure = 1, colorGrade, vignette, gamma = 1 }) {
  const distance = Math.hypot(((x + 0.5) / CANVAS.width) * 2 - 1, ((y + 0.5) / CANVAS.height) * 2 - 1) / Math.SQRT2
  const ramp = unitRange((distance - vignette.radius) / (1 - vignette.radius))
  const darkening = 1 - vignette.intensity * ramp * ramp * (3 - 2 * ramp)
  return [0, 1, 2].map((channel) => {
    const exposed = toSrgb(toLinear(pixel[channel] / 255) * exposure)
    const graded = (exposed - 0.5) * colorGrade.contrast + 0.5
    return Math.round(unitRange(graded * darkening) ** (1 / gamma) * 255)
  })
}

/** Edits a Project's scene file, returning what restores it. */
export async function rewriteScene(project, name, edit) {
  const file = path.join(project, `src/scenes/${name}.scene.json`)
  const original = await readFile(file, 'utf8')
  const scene = JSON.parse(original)
  edit(scene)
  await writeFile(file, `${JSON.stringify(scene, null, 2)}\n`)
  return () => writeFile(file, original)
}

// CA-22/I-15 (#203): preserve the pre-shadows lighting/depth oracle in
// test variants only. The shipped scene and all gameplay still default On.
export const shadowOff = (scene) => {
  scene.render = { ...scene.render, shadows: { ...scene.render?.shadows, quality: 'off' } }
}

/**
 * The page's console errors so far, for failure messages only: a scene
 * operation naming no scene fails without stepping or changing the live
 * scene, and its diagnostics carry them.
 */
async function browserErrors(call, client, project) {
  const probe = await call(client, 'control_runtime', { project_path: project, operation: 'scene', scene: '-waica-diagnostics-' })
  return probe.structuredContent?.error?.diagnostics?.browserErrors ?? []
}

/** One paused Run Session: load `scene`, step to FRAME, screenshot, snapshot, stop. */
async function capture({ helpers, client, project, chrome, scene }) {
  const { call, assertScreenshot, assertUrlClosed } = helpers
  const start = await call(client, 'start_project', {
    project_path: project,
    browser_executable_path: chrome.executablePath,
    timeout_ms: 15_000,
  })
  assert.equal(start.isError, undefined, `start_project failed: ${JSON.stringify(start)}`)
  try {
    if (scene !== 'main') {
      const swapped = await call(client, 'control_runtime', { project_path: project, operation: 'scene', scene })
      assert.equal(swapped.isError, undefined, `scene:'${scene}' failed: ${JSON.stringify(swapped)}`)
    }
    const stepped = await call(client, 'control_runtime', { project_path: project, operation: 'step', frames: FRAME })
    // A step that threw leaves the canvas undrawn: say why instead of sampling an empty frame.
    assert.equal(stepped.isError, undefined, `step in '${scene}' failed: ${JSON.stringify(stepped.structuredContent ?? stepped.content)}`)
    const shot = assertScreenshot(await call(client, 'capture_screenshot', { project_path: project }), 'paused', CANVAS)
    const inspected = await call(client, 'inspect_runtime', { project_path: project, entity_names: ['nobody'] })
    return { image: shot.image, snapshot: inspected.structuredContent.snapshot, browserErrors: await browserErrors(call, client, project) }
  } finally {
    const stopped = await call(client, 'stop_project', { project_path: project })
    assert.equal(stopped.structuredContent.stopped, true)
    await assertUrlClosed(start.structuredContent.url)
  }
}

/**
 * CA-8: main with Ambient Light 1 and no light draws exactly the unlit main.
 * Since the review, full Ambient Light skips the light-map altogether, so this
 * now holds by construction; the comparison stays as the guard.
 */
async function ambientOneParity({ helpers, client, project, chrome, inspector, label }) {
  const unlit = await capture({ helpers, client, project, chrome, scene: 'main' })
  const restore = await rewriteScene(project, 'main', (scene) => {
    scene.render = { ...scene.render, lighting: { ambient: { intensity: 1 } } }
  })
  const lit = await capture({ helpers, client, project, chrome, scene: 'main' }).finally(restore)
  await helpers.keepScreenshot(`${label}-main-ambient-1.png`, lit.image)
  assert.equal(lit.snapshot.lighting.ambient.intensity, 1)
  const compared = await inspector.compare(lit.image, unlit.image)
  assert.ok(compared.varied, 'the main screenshot must show a scene, not one flat color')
  assert.equal(compared.differing, 0, `lit main at ambient 1 must equal unlit main pixel for pixel; ${JSON.stringify(compared)}`)
  return { differing: compared.differing, unlit }
}

/** Logical place of a 3×3 rock whose fully transparent top band covers Torch-1's flame, in front of it in y-sort. */
const ROCK_IN_FRONT = { position: [5.685, 5.685], size: 3 }

const torchesOff = (scene) => {
  for (const entity of scene.entities) {
    if (entity.prefab === 'objects/torch') entity.overrides = { ...entity.overrides, Light: { intensity: 0 } }
  }
}

/** The dungeon variants each CA-15 assertion compares, by name. */
const DUNGEON_VARIANTS = {
  shipped: () => {},
  ambientOnly: torchesOff,
  fullAmbient: (scene) => {
    scene.render.lighting = { ambient: { intensity: 1 } }
  },
  // Fully lit, same Post Effect pipeline with the vignette at zero: only the darkening differs.
  fullAmbientNoVignette: (scene) => {
    scene.render.lighting = { ambient: { intensity: 1 } }
    scene.render.post = { vignette: { ...scene.render.post.vignette, intensity: 0 } }
  },
  // Review (a): the Post Effect at identity against no Post Effect at all, with a neutral exposure and gamma in the pass.
  identityPost: (scene) => {
    scene.render.post = { vignette: { ...scene.render.post.vignette, intensity: 0 }, exposure: 1, gamma: 1 }
  },
  stackedPost: (scene) => {
    scene.render.post = STACKED_POST
  },
  noPost: (scene) => {
    delete scene.render.post
  },
  // Review (b): a lit sprite in front of the flame, its transparent texels over it.
  rockInFront: (scene) => {
    scene.entities.push({
      name: 'RockInFront',
      prefab: 'objects/rock',
      position: ROCK_IN_FRONT.position,
      overrides: { Sprite: { width: ROCK_IN_FRONT.size, height: ROCK_IN_FRONT.size } },
    })
  },
  // Review (c): the unlit frame, and the Ambient Light alone, both without post.
  unlitNoPost: (scene) => {
    delete scene.render.lighting
    delete scene.render.post
  },
  ambientOnlyNoPost: (scene) => {
    torchesOff(scene)
    delete scene.render.post
  },
}

/** Every frame the leg reads: each dungeon variant, and main with a vignette and no Light. */
async function captureFrames({ helpers, client, project, chrome, label }) {
  const frames = {}
  for (const [name, edit] of Object.entries(DUNGEON_VARIANTS)) {
    const restore = await rewriteScene(project, 'dungeon', edit)
    frames[name] = await capture({ helpers, client, project, chrome, scene: 'dungeon' }).finally(restore)
  }
  const restore = await rewriteScene(project, 'main', (scene) => {
    scene.render = { ...scene.render, post: { vignette: { intensity: 0.45, radius: 0.35 } } }
  })
  frames.mainWithVignette = await capture({ helpers, client, project, chrome, scene: 'main' }).finally(restore)
  for (const [name, frame] of Object.entries(frames)) await helpers.keepScreenshot(`${label}-lighting-${name}.png`, frame.image)
  return frames
}

function assertDungeonSnapshot(snapshot) {
  assert.equal(snapshot.scene, 'dungeon')
  assert.deepEqual(snapshot.lighting.lights.map((light) => light.entity), ['Torch-1', 'Torch-2'])
  assert.deepEqual(
    snapshot.lighting.lights.map(({ x, y, radius }) => ({ x, y, radius })),
    [{ x: 3.5, y: 3.5, radius: 3 }, { x: 3.5, y: 5.5, radius: 3 }],
  )
  assert.ok(snapshot.lighting.ambient.intensity < 0.5, 'the dungeon is dark')
  assert.deepEqual(snapshot.post, { vignette: { intensity: 0.45, radius: 0.35 }, colorGrade: null, hdr: false, bloom: null, ambientOcclusion: null, exposure: 1, gamma: 1 })
}

/** Issue #434: exposure, color grade, vignette and gamma together draw what the same frame without them predicts, in that order. */
function assertStackedPost({ noPost, stackedPost }) {
  const measured = Object.fromEntries(['lit', 'edge'].map((point) => {
    const predicted = predictedPost(noPost[point], DUNGEON_SAMPLES[point], STACKED_POST)
    return [point, { from: noPost[point], drawn: stackedPost[point], predicted, difference: maxChannelDifference(stackedPost[point], predicted) }]
  }))
  const difference = Math.max(...Object.values(measured).map((point) => point.difference))
  assert.ok(difference <= POST_TOLERANCE, `stacked Post Effects must match the prediction within ${POST_TOLERANCE}; ${JSON.stringify(measured)}`)
  return measured
}

/** Review (c): what the CPU reference predicts for the Ambient Light alone over an unlit pixel. */
async function predictedAmbient(snapshot, unlitPixel) {
  const { lightMapValue } = await import('../packages/engine/dist/light-field.js')
  const { color, intensity } = snapshot.lighting.ambient
  const channels = [1, 3, 5].map((at) => (Number.parseInt(color.slice(at, at + 2), 16) / 255) * intensity)
  // The light-map is 8-bit: the multiplier the frame is multiplied by is the stored byte.
  const stored = lightMapValue({ ambient: channels, lights: [], grid: null }, { x: 0, y: 0 }).map((m) => Math.round(m * 255) / 255)
  return [0, 1, 2].map((channel) => Math.round(unlitPixel[channel] * stored[channel]))
}

/**
 * CA-15: near a torch is brighter than the ambient-only frame; behind the
 * wall from both torches it matches it; the Emissive flame ignores the
 * Ambient Light and shows through a lit sprite's transparent texels; the
 * vignette darkens a corner and leaves the centre; post at identity equals no
 * post; the Ambient Light alone matches the CPU reference.
 */
async function dungeonAssertions({ frames, samples, inspector, unlitMain }) {
  const { shipped, ambientOnly, fullAmbient, fullAmbientNoVignette, rockInFront, unlitNoPost, ambientOnlyNoPost } = samples
  const interior = await inspector.evaluate(compareInteriorInPage, { left: frames.identityPost.image, right: frames.noPost.image })
  const unlitMainCentre = (await inspector.evaluate(samplesInPage, { base64: unlitMain.image, points: { centre: DUNGEON_SAMPLES.centre } })).centre
  const predicted = {}
  for (const point of ['lit', 'shadowed', 'edge', 'centre']) predicted[point] = await predictedAmbient(frames.ambientOnlyNoPost.snapshot, unlitNoPost[point])
  const measured = {
    litOverAmbient: brightness(shipped.lit) - brightness(ambientOnly.lit),
    shadowDifference: maxChannelDifference(shipped.shadowed, ambientOnly.shadowed),
    flameDifference: maxChannelDifference(shipped.flame, fullAmbient.flame),
    flameThroughSprite: maxChannelDifference(rockInFront.flame, shipped.flame),
    edgeDarkening: brightness(fullAmbientNoVignette.edge) - brightness(fullAmbient.edge),
    centreDifference: maxChannelDifference(fullAmbientNoVignette.centre, fullAmbient.centre),
    identityInterior: interior,
    mainVignetteCentre: maxChannelDifference(samples.mainWithVignette.centre, unlitMainCentre),
    ambientVersusReference: Math.max(...Object.entries(predicted).map(([point, value]) => maxChannelDifference(ambientOnlyNoPost[point], value))),
    predicted,
    samples,
  }
  const detail = JSON.stringify(measured)
  assert.ok(measured.litOverAmbient > 0, `a point near a torch must be brighter than the ambient-only frame; ${detail}`)
  assert.ok(measured.shadowDifference <= SHADOW_TOLERANCE, `behind the wall must match the ambient-only frame within ${SHADOW_TOLERANCE}; ${detail}`)
  assert.equal(measured.flameDifference, 0, `the Emissive flame must not change with the Ambient Light; ${detail}`)
  assert.equal(measured.flameThroughSprite, 0, `the Emissive flame must show through a lit sprite's transparent texels; ${detail}`)
  assert.ok(measured.edgeDarkening >= VIGNETTE_MIN_DARKENING, `the vignette must darken towards a corner; ${detail}`)
  assert.ok(measured.centreDifference <= SHADOW_TOLERANCE, `the vignette must leave the centre; ${detail}`)
  assert.ok(interior.interior > 10_000, `the identity comparison must cover the frame's flat regions; ${detail}`)
  assert.equal(interior.differing, 0, `a Post Effect at identity must equal no Post Effect on every interior pixel; ${detail}`)
  assert.ok(!blankSamples(samples.mainWithVignette), `main with a vignette and no Light must render; ${detail}`)
  assert.equal(measured.mainVignetteCentre, 0, `main with a vignette must keep its centre equal to unlit main; ${detail}`)
  assert.ok(measured.ambientVersusReference <= 1, `the Ambient Light alone must match the CPU reference within 1; ${detail}`)
  const summary = { ...measured }
  delete summary.samples
  return summary
}

/** The whole lighting leg; `helpers` are runtime-e2e.mjs's own. */
export async function runLightingLeg({ client, root, parent, chrome, viteBin, engineRoot, playwright, label, helpers }) {
  const project = await helpers.makeDemoProject({
    client, root, parent, viteBin, engineRoot, archetype: 'isometric', name: 'waica-lighting',
  })
  const inspector = await helpers.openPngInspector(playwright, chrome.executablePath)
  try {
    const parity = await ambientOneParity({ helpers, client, project, chrome, inspector, label })
    const frames = await captureFrames({ helpers, client, project, chrome, label })
    assertDungeonSnapshot(frames.shipped.snapshot)
    const samples = {}
    for (const [name, frame] of Object.entries(frames)) {
      samples[name] = await inspector.evaluate(samplesInPage, { base64: frame.image, points: DUNGEON_SAMPLES })
    }
    const dungeon = await dungeonAssertions({ frames, samples, inspector, unlitMain: parity.unlit })
    return { lighting: { ambientOneDifferingPixels: parity.differing, dungeon, stackedPost: assertStackedPost(samples) } }
  } finally {
    await inspector.close()
  }
}
