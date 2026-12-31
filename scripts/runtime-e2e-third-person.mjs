// Issue #181 CA-35, CA-36: the third-person demo leg, which replaced the 3D
// smoke leg of issues #154, #159 and #166. A generated `third-person` demo
// Project boots on the archetype's dungeon courtyard, through a real Render
// Backend. The leg asserts validate_project, the glbs loaded after a scene
// swap, the snapshot (the orbit camera's view, the Sun and the torches), the
// decoded pixels where the frame draws (the sky, the lit ground, a torch's
// warm pool, depth order and a 3D particle), then plays the demo: the physics
// and the Animator, the camera-relative walk, the camera pulled in by a wall, a
// fight with a roll through a strike, and a respawn at a checkpoint.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { CLIPS, clipDuration, poseHashOf } from './runtime-e2e-animation.mjs'
import { brightness, maxChannelDifference, POST_TOLERANCE, predictedPost, rewriteScene, samplesInPage } from './runtime-e2e-lighting.mjs'
import { assertBloom, BOARD_EFFECTS } from './runtime-e2e-third-person-bloom.mjs'
import { exerciseChase, exerciseCombat, exerciseOpenRoll, exerciseRespawn } from './runtime-e2e-third-person-combat.mjs'
import { assertOcclusion } from './runtime-e2e-third-person-occlusion.mjs'
import { assertParticles } from './runtime-e2e-third-person-particles.mjs'
import { exerciseCameraCollision, exerciseSimulation, SCENE } from './runtime-e2e-third-person-play.mjs'

/** The frame every variant is captured at, as the other screenshot legs do. */
const FRAME = 13
const CANVAS = { width: 640, height: 360 }
/** The Game's clear color (template main.ts): what shows above the courtyard's far wall. */
const BACKGROUND = [0x1a, 0x1a, 0x2e]
const BACKGROUND_TOLERANCE = 4
/** The demo's glbs (the Knight, the Skeleton Warrior and seven dungeon pieces), plus the Rapier module the 3D scene loads. */
const DEMO_ASSETS = 10

const warmth = (pixel) => pixel[0] - pixel[2]

/** Where world points land in the 640x360 screenshot, through the camera the snapshot reports. */
async function projector(view) {
  const { THREE, placePerspectiveCamera, resolvePerspectiveCamera, worldToNormalized } = await import('../packages/engine/dist/index.js')
  const camera = new THREE.PerspectiveCamera()
  const lens = resolvePerspectiveCamera({ kind: 'perspective', position: view.position, target: view.target, fov: view.fov })
  placePerspectiveCamera(camera, lens, CANVAS.width / CANVAS.height)
  return ([x, y, z]) => {
    const at = worldToNormalized(camera, { x, y, z })
    assert.ok(at, `the point ${x}, ${y}, ${z} must be in front of the camera`)
    return { x: Math.round(at.nx * CANVAS.width), y: Math.round(at.ny * CANVAS.height) }
  }
}

/** A red box between the camera and the Player, spawned first or last. */
const BLOCKER = { name: 'Blocker', position: [1, 1.5, 6.5], components: [{ type: 'Model', props: { shape: 'box', color: 0xff0000, size: 1.5 } }] }

/** A board, white by default, in front of the Player and a light close to its left side, which draws all of a white one brighter than white (issue #434). */
const boardEntities = ({ color = 0xffffff, light = { intensity: 15 } }) => [
  { name: 'Board', position: [1, 2, 5.5], components: [{ type: 'Model', props: { shape: 'box', color, size: 1.5 } }] },
  { name: 'Board Light', position: [0.45, 2, 6.95], components: [{ type: 'PointLight', props: light }] },
]

/**
 * The pixels the leg reads: the sky above the far wall, the floor near the
 * Player, the floor under the north-west torch and a floor point out of every
 * torch's reach, the blocker's centre, the board's face right under its
 * light and at its other side, and the far wall just over the board.
 */
async function samplePoints(view) {
  const project = await projector(view)
  return {
    sky: { x: CANVAS.width / 2, y: Math.round(CANVAS.height * 0.03) },
    floor: project([2, 0, 6]),
    underTorch: project([-4, 0, -8.6]),
    farFromTorches: project([-8, 0, -1]),
    // The glb floor's visible top is y=0.05. Both points were raycast-confirmed
    // on real floor meshes at the shipped frame, not on a torch or wall.
    shippedPool: project([-4, 0.05, -8.6]),
    shippedControl: project([-8, 0.05, -1]),
    blocker: project(BLOCKER.position),
    boardNear: project([0.45, 2, 6.25]),
    boardFar: project([1.6, 2, 6.25]),
    overBoard: project([0.45, 2.95, 4.75]),
  }
}

/** One paused Run Session over the scene as `edit` leaves it: boot, reload the scene, step to FRAME, screenshot, snapshot, and the pixels at what `pointsOf` answers for the view. */
async function capture({ helpers, client, project, chrome, inspector }, edit, pointsOf = samplePoints) {
  const { call, assertScreenshot, assertUrlClosed } = helpers
  const restore = await rewriteScene(project, SCENE, edit)
  const start = await call(client, 'start_project', { project_path: project, browser_executable_path: chrome.executablePath, timeout_ms: 30_000 })
  try {
    assert.equal(start.isError, undefined, `start_project failed: ${JSON.stringify(start)}`)
    const swapped = await call(client, 'control_runtime', { project_path: project, operation: 'scene', scene: SCENE })
    assert.equal(swapped.isError, undefined, `scene:'${SCENE}' failed: ${JSON.stringify(swapped)}`)
    const stepped = await call(client, 'control_runtime', { project_path: project, operation: 'step', frames: FRAME })
    assert.equal(stepped.isError, undefined, `step in capture failed: ${JSON.stringify(stepped)}`)
    const image = assertScreenshot(await call(client, 'capture_screenshot', { project_path: project }), 'paused', CANVAS).image
    const inspected = await call(client, 'inspect_runtime', { project_path: project })
    assert.equal(inspected.isError, undefined, `inspect_runtime failed: ${JSON.stringify(inspected)}`)
    const snapshot = inspected.structuredContent.snapshot
    const points = await pointsOf(snapshot.view)
    const samples = await inspector.evaluate(samplesInPage, { base64: image, points })
    return { image, snapshot, points, samples, assets: { booted: start.structuredContent.assets, swapped: swapped.structuredContent.assets } }
  } finally {
    const stopped = await call(client, 'stop_project', { project_path: project })
    await restore()
    // A start that failed has no session to stop: its error above is the one to see.
    if (start.isError === undefined) {
      assert.equal(stopped.structuredContent.stopped, true)
      await assertUrlClosed(start.structuredContent.url)
    }
  }
}

/** validate_project on a plain third-person demo: zero errors, and one component-space-mismatch with a PlatformerMotor on the Player. */
async function assertValidates({ helpers, client, parent }) {
  const project = path.join(parent, 'waica-third-person-validation')
  const created = await helpers.call(client, 'create_project', { project_path: project, start: 'demo', archetype: 'third-person' })
  assert.equal(created.isError, undefined, `create_project failed: ${JSON.stringify(created)}`)
  const validated = await helpers.call(client, 'validate_project', { project_path: project })
  const { summary, findings } = validated.structuredContent
  assert.equal(summary.errors, 0, `validate_project must report no error; ${JSON.stringify(findings.filter((finding) => finding.severity === 'error'))}`)
  const restore = await rewriteScene(project, SCENE, (scene) => {
    const player = scene.entities.find((entity) => entity.name === 'Player')
    player.components = [...(player.components ?? []), { type: 'PlatformerMotor' }]
  })
  try {
    const mismatched = (await helpers.call(client, 'validate_project', { project_path: project })).structuredContent.findings
    const mismatches = mismatched.filter((finding) => finding.code === 'component-space-mismatch')
    assert.equal(mismatches.length, 1, `a PlatformerMotor in the 3D demo must be one component-space-mismatch; ${JSON.stringify(mismatches)}`)
    assert.match(mismatches[0].message, /PlatformerMotor/)
  } finally {
    await restore()
  }
  return summary
}

/** The glbs loaded: at boot all nine and Rapier, and after the scene swap nothing pending or failed. */
function assertGlbLoaded({ booted, swapped }) {
  assert.ok(booted && swapped, `start_project and the scene swap must carry assets; ${JSON.stringify({ booted, swapped })}`)
  assert.equal(booted.loaded, DEMO_ASSETS, `the demo must load its nine glbs and Rapier; ${JSON.stringify(booted)}`)
  assert.deepEqual(swapped, { pending: 0, loaded: DEMO_ASSETS, failed: 0 }, `the swap must leave every glb loaded; ${JSON.stringify({ booted, swapped })}`)
}

/** The skeletons and the gilded blade the Gate's instance overrides (issue #362, ADR 0061). */
const SKELETONS = ['Skeleton West', 'Skeleton East', 'Skeleton Gate']
const GILDED_BLADE = '#d4af37'

/** The blade color a Model's state holds, as the snapshot projects it. */
const modelColor = (entity) => entity.components.find((component) => component.type === 'Model')?.state?.color

/**
 * Each skeleton's sword, which its prefab holds (issue #362, ADR 0061): the
 * Sword hangs from that skeleton, in its hand (within reach of its body), and
 * its Blade and Guard from the Sword; the Gate's blade alone is gilded.
 */
function assertSkeletonSwords(snapshot) {
  const swords = SKELETONS.map((name) => {
    const skeleton = snapshot.entities.find((entity) => entity.name === name)
    assert.ok(skeleton, `the snapshot must hold ${name}`)
    const sword = snapshot.entities.find((entity) => entity.name === 'Sword' && entity.parent === skeleton.id)
    assert.ok(sword, `${name} must hold a Sword its prefab gives it; ${JSON.stringify(snapshot.entities.filter((entity) => entity.name === 'Sword'))}`)
    const parts = snapshot.entities.filter((entity) => entity.parent === sword.id)
    assert.deepEqual(parts.map((part) => part.name).sort(), ['Blade', 'Guard'], `${name}'s blade and guard must hang from its sword`)
    const [at, feet] = [sword.transform.position, skeleton.transform.position]
    const reach = Math.hypot(at.x - feet.x, at.y - feet.y, at.z - feet.z)
    assert.ok(reach > 0.2 && reach < 2, `${name}'s sword must sit in its hand, off its feet; ${JSON.stringify({ reach, feet, at })}`)
    return modelColor(parts.find((part) => part.name === 'Blade'))
  })
  assert.equal(swords[2], GILDED_BLADE, `the Gate's child override must gild its blade; ${JSON.stringify(swords)}`)
  assert.ok(swords[0] && swords[0] === swords[1] && swords[0] !== GILDED_BLADE, `the other blades must keep the prefab's steel; ${JSON.stringify(swords)}`)
  assert.equal(snapshot.entities.filter((entity) => entity.name === 'Sword').length, SKELETONS.length, 'only the skeletons hold swords')
}

/** The snapshot of the demo: space, the orbit camera following the Player, a Model per level piece, the Sun, four torches and the courtyard spot (issue #204 CA-14). */
function assertSnapshot(snapshot, scene) {
  assert.equal(snapshot.scene, SCENE)
  assert.equal(snapshot.space, '3d')
  assert.deepEqual({ ...snapshot.view, position: undefined, target: undefined }, { kind: 'perspective', position: undefined, target: undefined, fov: 55, follow: 'Player', yaw: 0, pitch: 20, distance: 6, distanceActual: 6 })
  const models = snapshot.entities.filter((entity) => entity.components.some((component) => component.type === 'Model'))
  // The scene's entries but the Sun and the Courtyard Spot, and each skeleton's blade and guard (its Sword is an empty grip).
  assert.equal(models.length, scene.entities.length - 2 + 2 * SKELETONS.length, 'every entry but the Sun and the Courtyard Spot draws a Model, and so do the blade and guard of each skeleton')
  assertSkeletonSwords(snapshot)
  assert.equal(snapshot.lighting.sun.length, 1)
  assert.equal(snapshot.lighting.pointLights.length, 4, 'the four wall torches light the courtyard')
  assert.equal(snapshot.lighting.spotLights.length, 1, 'one spot light shines down on the courtyard centre')
  const [spot] = snapshot.lighting.spotLights
  assert.deepEqual({ entity: spot.entity, position: spot.position, direction: spot.direction, distance: spot.distance, shadows: spot.shadows.enabled }, { entity: 'Courtyard Spot', position: [0, 5, 0], direction: [0, -1, 0], distance: 12, shadows: true }, 'the spot hangs over the yard centre, points down and casts shadows by default')
  assert.deepEqual(snapshot.lighting.lights, [], 'a 3D scene has none of the 2D Lights')
}

/** Margins under what the leg measured on webgl2 (issue #181, Linux Chrome 150): the floor 92 over the sky, the pool's warmth 28 (0 with the torches off). */
const MIN_FLOOR_OVER_SKY = 40
const MIN_POOL_WARMTH = 15

/** The frame draws the courtyard: the clear color above the far wall, a lit floor, a warm pool under a torch. */
async function assertFrame({ inspector, image, samples }) {
  const range = await inspector.range(image)
  const spread = Math.max(...[0, 1, 2].map((channel) => range.max[channel] - range.min[channel]))
  assert.ok(spread >= 60, `the frame must show a scene, not one flat color; ${JSON.stringify(range)}`)
  assert.ok(maxChannelDifference(samples.sky, BACKGROUND) <= BACKGROUND_TOLERANCE, `above the far wall the frame must show the clear color; ${JSON.stringify(samples)}`)
  assert.ok(brightness(samples.floor) > brightness(samples.sky) + MIN_FLOOR_OVER_SKY, `the floor must be lit; ${JSON.stringify(samples)}`)
  const pool = warmth(samples.underTorch) - warmth(samples.farFromTorches)
  assert.ok(pool >= MIN_POOL_WARMTH, `the floor under a torch must be warmer than out of the torches' reach; ${JSON.stringify({ pool, samples })}`)
  return pool
}

const torchesOff = (scene) => {
  for (const entity of scene.entities.filter((candidate) => candidate.prefab === 'tiles/torch')) {
    entity.overrides = { ...entity.overrides, PointLight: { ...entity.overrides?.PointLight, intensity: 0 } }
  }
}

// CA-22/I-15 (#203): preserve the pre-shadows lighting/depth oracle in
// test variants only. The shipped scene and all gameplay still default On.
const shadowOff = (scene) => {
  scene.render = { ...scene.render, shadows: { ...scene.render?.shadows, quality: 'off' } }
}

/** Additional shipped-scene oracle; the legacy Shadows Off thresholds stay unchanged. */
export function assertShippedTorchContribution(lit, dark) {
  const warmthGain = warmth(lit.shippedPool) - warmth(dark.shippedPool)
  const brightnessGain = brightness(lit.shippedPool) - brightness(dark.shippedPool)
  const controlDelta = maxChannelDifference(lit.shippedControl, dark.shippedControl)
  const measured = { warmthGain, brightnessGain, controlDelta, lit, dark }
  // WebGL2 measured 30 warmth / 53 brightness, with no distant-control change.
  assert.ok(warmthGain >= 15, `shipped shadows-on torches must warm the visible floor; ${JSON.stringify(measured)}`)
  assert.ok(brightnessGain >= 25, `shipped shadows-on torches must brighten the visible floor; ${JSON.stringify(measured)}`)
  assert.ok(controlDelta <= 2, `torches must not change the floor beyond their reach; ${JSON.stringify(measured)}`)
  return { warmthGain, brightnessGain, controlDelta }
}

function assertMatchedTorchFrames(lit, dark) {
  assert.equal(lit.snapshot.frame, FRAME)
  assert.equal(dark.snapshot.frame, FRAME)
  assert.equal(lit.snapshot.mode, 'paused')
  assert.equal(dark.snapshot.mode, 'paused')
  assert.deepEqual(dark.snapshot.view, lit.snapshot.view, 'torch variants must use the same camera')
  assert.deepEqual(dark.points, lit.points, 'torch variants must sample the same projected floor points')
  assert.notEqual(lit.snapshot.lighting.shadows.quality, 'off', 'the additional oracle must cover shipped shadows On')
  const withoutIntensity = (lighting) => ({ ...lighting, pointLights: lighting.pointLights.map((light) => ({ ...light, intensity: undefined })) })
  assert.deepEqual(withoutIntensity(dark.snapshot.lighting), withoutIntensity(lit.snapshot.lighting), 'only torch intensity may change, not shadows or other lighting')
  const models = (snapshot) => snapshot.entities.map(({ name, transform, components }) => ({ name, transform, models: components.filter(({ type }) => type === 'Model') }))
  assert.deepEqual(models(dark.snapshot), models(lit.snapshot), 'geometry and Model participation flags must stay unchanged')
  assert.equal(lit.snapshot.lighting.pointLights.length, 4)
  assert.ok(lit.snapshot.lighting.pointLights.every((light) => light.intensity > 0 && light.shadows.enabled))
  assert.ok(dark.snapshot.lighting.pointLights.every((light) => light.intensity === 0 && light.shadows.enabled))
}

async function assertShippedTorches(context, shipped) {
  const dark = await capture(context, torchesOff)
  await context.keep('shipped-torches-off', dark.image)
  assertMatchedTorchFrames(shipped, dark)
  return {
    ...assertShippedTorchContribution(shipped.samples, dark.samples),
    frame: FRAME, view: shipped.snapshot.view, shadows: shipped.snapshot.lighting.shadows,
    points: { pool: shipped.points.shippedPool, control: shipped.points.shippedControl },
    samples: { lit: shipped.samples, dark: dark.samples },
  }
}

/** Depth, not spawn order, decides what is in front: the red box hides what is behind it either way, pixel for pixel. */
async function assertDepthOrder(context) {
  const first = await capture(context, (scene) => {
    shadowOff(scene)
    scene.entities.unshift(BLOCKER)
  })
  const last = await capture(context, (scene) => {
    shadowOff(scene)
    scene.entities.push(BLOCKER)
  })
  await context.keep('shadow-off-blocker-first', first.image)
  await context.keep('shadow-off-blocker-last', last.image)
  const [r, g, b] = first.samples.blocker
  assert.ok(r > 120 && g < 60 && b < 60, `the near red box must be drawn in front; ${JSON.stringify(first.samples.blocker)}`)
  const compared = await context.inspector.compare(first.image, last.image)
  assert.equal(compared.differing, 0, `spawn order must not change the frame; ${JSON.stringify(compared)}`)
  return { differingPixels: compared.differing, blocker: first.samples.blocker }
}

/** The board, with its `color` and its `light`'s props if given, drawn with `post` as the scene's Post Effects; undefined declares none. */
async function captureBoard(context, name, { post, ...board } = {}) {
  const frame = await capture(context, (scene) => {
    shadowOff(scene)
    scene.render.post = post
    scene.entities.push(...boardEntities(board))
  })
  await context.keep(`board-${name}`, frame.image)
  return frame
}

/** How far apart the board's two points must be once tone mapping keeps their detail: a margin, not a tolerance. */
const MIN_ROLLED_OFF = 5

/**
 * Issue #434: light above white clips without `hdr` and keeps its detail with it, exposure darkens what it rolled
 * off, the vignette and the color grade apply on top as in any scene, and the neutral values change no pixel. Over
 * the same board, the bloom (issue #442).
 */
async function assertHighRange(context) {
  const plain = await captureBoard(context, 'plain')
  const neutral = await captureBoard(context, 'neutral', { post: { exposure: 1, gamma: 1 } })
  const hdr = await captureBoard(context, 'hdr', { post: { hdr: true } })
  const dimmed = await captureBoard(context, 'hdr-dimmed', { post: { hdr: true, exposure: 0.5 } })
  const graded = await captureBoard(context, 'hdr-graded', { post: { hdr: true, ...BOARD_EFFECTS } })
  const compared = await context.inspector.compare(neutral.image, plain.image)
  const predicted = predictedPost(hdr.samples.boardFar, hdr.points.boardFar, BOARD_EFFECTS)
  const boardOf = ({ samples }) => ({ near: samples.boardNear, far: samples.boardFar })
  const measured = {
    neutralDiffering: compared.differing,
    rolledOff: maxChannelDifference(hdr.samples.boardNear, hdr.samples.boardFar),
    dimming: brightness(hdr.samples.boardFar) - brightness(dimmed.samples.boardFar),
    gradedDifference: maxChannelDifference(graded.samples.boardFar, predicted),
    predicted, plain: boardOf(plain), hdr: boardOf(hdr), dimmed: boardOf(dimmed), graded: boardOf(graded),
  }
  const detail = JSON.stringify(measured)
  assert.equal(measured.neutralDiffering, 0, `a neutral exposure and gamma must change no pixel; ${detail}`)
  assert.deepEqual([...plain.samples.boardNear, ...plain.samples.boardFar], Array(8).fill(255), `without hdr the board must clip to white; ${detail}`)
  assert.ok(measured.rolledOff >= MIN_ROLLED_OFF, `with hdr the board must keep its detail above white; ${detail}`)
  assert.ok(measured.dimming > 0, `half the exposure must darken the board; ${detail}`)
  assert.ok(measured.gradedDifference <= POST_TOLERANCE, `the color grade and the vignette must apply over the tone-mapped frame; ${detail}`)
  assert.deepEqual(dimmed.snapshot.post, { vignette: null, colorGrade: null, hdr: true, bloom: null, ambientOcclusion: null, exposure: 0.5, gamma: 1 })
  return { ...measured, bloom: await assertBloom(hdr, (name, options) => captureBoard(context, name, options)) }
}

/** The pixel checks, required on every Render Backend leg that runs (pull request CI runs WebGL2 alone, ADR 0054). */
async function assertPixels(context, shipped) {
  const legacy = await capture(context, shadowOff)
  await context.keep('shadow-off-lit', legacy.image)
  const pool = await assertFrame({ inspector: context.inspector, image: legacy.image, samples: legacy.samples })
  const dark = await capture(context, (scene) => [shadowOff, torchesOff].forEach((edit) => edit(scene)))
  await context.keep('shadow-off-torches-off', dark.image)
  const darkPool = warmth(dark.samples.underTorch) - warmth(dark.samples.farFromTorches)
  assert.ok(darkPool < pool / 2, `without the torches' light the pool must fade; ${JSON.stringify({ pool, darkPool })}`)
  return {
    lightingOracle: 'explicit-shadows-off', samples: legacy.samples, pool, darkPool, depth: await assertDepthOrder(context),
    highRange: await assertHighRange(context),
    particles: await assertParticles(context, { capture, projector, shadowOff }),
    occlusion: await assertOcclusion(context, { capture, projector, shadowOff }),
    ...(context.includeShadows ? { shippedTorches: await assertShippedTorches(context, shipped) } : {}),
  }
}

/**
 * Draws the Project's courtyard plainly from now on: no Post Effects, no flames and the ambient light the pixel
 * thresholds were set under, so they measure the lights and not the bloom around the torches.
 */
async function drawPlainly(project) {
  const files = [
    [`src/scenes/${SCENE}.scene.json`, (scene) => { scene.render = { ...scene.render, post: undefined, lighting: { ambient: { color: '#b8c8ff', intensity: 0.55 } } } }],
    ['src/tiles/torch.tile.json', (torch) => { delete torch.children }],
  ]
  for (const [name, edit] of files) {
    const file = path.join(project, name)
    const json = JSON.parse(await readFile(file, 'utf8'))
    edit(json)
    await writeFile(file, JSON.stringify(json))
  }
}

/**
 * The demo booted and walked: the shipped frame and its pose hash, the
 * simulation, the pixels and the camera collision. The only part that reads
 * the scene and decodes pixels, so the only one that opens the PNG inspector.
 */
async function lookAround(context) {
  const { helpers, playwright, project, chrome, keep } = context
  const scene = JSON.parse(await readFile(path.join(project, `src/scenes/${SCENE}.scene.json`), 'utf8'))
  const inspector = await helpers.openPngInspector(playwright, chrome.executablePath)
  const looking = { ...context, inspector }
  try {
    const shipped = await capture(looking, () => {})
    await keep('shipped', shipped.image)
    assertGlbLoaded(shipped.assets)
    assertSnapshot(shipped.snapshot, scene)
    assert.ok(shipped.snapshot.post.hdr && shipped.snapshot.post.bloom, `the demo ships high dynamic range and bloom; ${JSON.stringify(shipped.snapshot.post)}`)
    await drawPlainly(project)
    const plain = await capture(looking, () => {})
    const poseHashAt = { frame: FRAME, hash: poseHashOf(shipped.snapshot) }
    assert.match(poseHashAt.hash ?? '', /^[0-9a-f]{8}$/, `the snapshot at frame ${FRAME} must carry the Player's pose hash; ${JSON.stringify(poseHashAt)}`)
    const idleDuration = await clipDuration(path.join(project, 'src/art/knight.glb'), CLIPS.idle)
    const play = await exerciseSimulation(looking, { gravity: scene.simulation.gravity, inspector, keep, idleDuration })
    const pixels = await assertPixels(looking, plain)
    const camera = await exerciseCameraCollision(looking)
    return { animation: { ...play.animation, poseHashAt }, play, pixels, camera }
  } finally {
    await inspector.close()
  }
}

/** The leg's parts in the order the whole leg runs them; CI runs each as a group of its own (runtime-e2e-policy.mjs). */
const PARTS = {
  look: lookAround,
  combat: async (context) => ({ combat: await exerciseCombat(context), roll: await exerciseOpenRoll(context), chase: await exerciseChase(context) }),
  respawn: async (context) => ({ respawn: await exerciseRespawn(context) }),
}

/** A part this leg does not have is a mistake, never a smaller leg. */
function assertKnownParts(parts) {
  const unknown = parts.filter((part) => !Object.hasOwn(PARTS, part))
  if (unknown.length > 0) throw new Error(`unknown third-person part: ${unknown.join(', ')} (known: ${Object.keys(PARTS).join(', ')})`)
}

/** The third-person leg, whole or only some of its `parts`; `helpers` are runtime-e2e.mjs's own. */
export async function runThirdPersonLeg({ client, root, parent, chrome, viteBin, engineRoot, playwright, label, helpers, includeShadows = true, parts = Object.keys(PARTS) }) {
  assertKnownParts(parts)
  const validation = parts.includes('look') ? { validation: await assertValidates({ helpers, client, parent }) } : {}
  const project = await helpers.makeDemoProject({ client, root, parent, viteBin, engineRoot, archetype: 'third-person', name: 'waica-third-person' })
  const keep = (name, image) => helpers.keepScreenshot(`${label}-third-person-${name}.png`, image)
  const context = { helpers, client, project, chrome, playwright, keep, includeShadows }
  const thirdPerson = { ...validation }
  for (const part of parts) Object.assign(thirdPerson, await PARTS[part](context))
  return { thirdPerson }
}
