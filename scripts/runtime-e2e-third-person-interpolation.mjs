// Issues #464 and #469, ADR 0071 and ADR 0074: the third-person demo, which
// sets `interpolate: true`, drawn between its last two Simulation Steps by a
// real Render Backend. It opens the Project in a page of its own, without the
// Runtime Bridge: a Run Session always draws the last step exactly. The time
// scale is low, so most frames run no step even where the software renderer is
// slow. A probe in the page reads what each frame draws, at the render itself,
// while the Player walks: the Player, its bones and the camera are between the
// two steps, where `stepFraction` says, the Player stands still on the screen
// as its limbs move, and the game reads the exact places and poses before and
// after the draw. It checks numbers, not pixels.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { serveProject } from './runtime-e2e-asset-prepare.mjs'
import { rewriteScene } from './runtime-e2e-lighting.mjs'
import { SCENE, withoutSkeletons } from './runtime-e2e-third-person-play.mjs'

const VIEWPORT = { width: 320, height: 180 }
/** A step every 20 frames at 60 Hz, and still less than one a frame at 5 frames per second. */
const TIME_SCALE = 0.05
/** What the walk must last to be judged. */
const WALK = { frames: 30, steps: 10 }
/** How far, in units and radians, a frame may draw from where it should: the arithmetic alone. */
const MAX_DRIFT = 1e-5
/** How far the Player may go on the screen while the camera follows it, in CSS px. */
const MAX_SCREEN_DRIFT = 0.01
/** The walk and the turn of one step that count as moving, in units and radians. */
const MOVING = 0.01
/** How far a bone has to go from one frame to the next to count as moving, in radians and in units: far more than the arithmetic. */
const POSING = 1e-3
const TIMEOUT_MS = 60_000

/** What every new third-person Project's main.ts has. */
const OPTION = '\n    interpolate: true,\n'
/** Where the Game comes within the probe's reach. */
const ANCHOR = '  game.registerSceneCatalog({ scenes, registry })\n'

/** Edits the Project's main.ts so that a page of its own reaches the Game, returning what restores it. */
export async function exposeGame(project) {
  const file = path.join(project, 'src/main.ts')
  const original = await readFile(file, 'utf8')
  for (const line of [OPTION, ANCHOR]) assert.ok(original.includes(line), `the Project's main.ts must have ${JSON.stringify(line)}`)
  await writeFile(file, original.replace(ANCHOR, `  Object.assign(window, { __waica: { game } })\n${ANCHOR}`))
  return () => writeFile(file, original)
}

/** Nobody to fight, and no shadow maps, which only make the software renderer slower. */
export const quietYard = (scene) => {
  withoutSkeletons(scene)
  scene.render = { ...scene.render, shadows: { ...scene.render?.shadows, quality: 'off' } }
}

// The functions down to `probed` run in the page, serialized by Playwright: each reads only its argument and globals.

/** Before the page's own scripts: `__poses`, what the probe reads and compares the Player, its bones and the camera with. */
function installPoses() {
  const poseOf = ({ position, quaternion }) => ({ position: position.clone(), quaternion: quaternion.clone() })
  const mixed = (from, to, fraction) => ({
    position: from.position.clone().lerp(to.position, fraction),
    quaternion: from.quaternion.clone().slerp(to.quaternion, fraction),
  })
  // The angle by the distance between the two: a clip's keys are a hair off unit length, which `angleTo` reads as an angle.
  const turnBetween = (a, b) => {
    const off = (sign) => Math.hypot(a.x - sign * b.x, a.y - sign * b.y, a.z - sign * b.z, a.w - sign * b.w)
    return 4 * Math.asin(Math.min(1, off(1) / 2, off(-1) / 2))
  }
  const gapOf = (a, b) => Math.max(a.position.distanceTo(b.position), turnBetween(a.quaternion, b.quaternion))
  const bonesOf = (entity) => {
    const bones = []
    const { handle } = entity.components.find((component) => component.handle?.root?.isObject3D)
    handle.root.traverse((node) => node.isBone && bones.push(node))
    return bones
  }
  const bent = (a, b) => Math.max(...a.bones.map((bone, index) => gapOf(bone, b.bones[index])))
  globalThis.__poses = {
    read: (game) => ({ player: poseOf(game.find('Player').node), camera: poseOf(game.camera), bones: bonesOf(game.find('Player')).map(poseOf) }),
    /** All of them, `fraction` of the way from one step to the next. */
    between: (from, to, fraction) => ({
      player: mixed(from.player, to.player, fraction),
      camera: mixed(from.camera, to.camera, fraction),
      bones: from.bones.map((bone, index) => mixed(bone, to.bones[index], fraction)),
    }),
    /** How far the bone that differs most is from one to the other. */
    bent,
    apart: (a, b) => Math.max(gapOf(a.player, b.player), gapOf(a.camera, b.camera), bent(a, b)),
  }
}

/** Slows the game down and leaves in `__probe` what each frame draws, next to what the last two steps left. */
function installProbe(timeScale) {
  const { game } = globalThis.__waica
  const { between, apart, bent } = globalThis.__poses
  const { renderer } = game
  const read = () => globalThis.__poses.read(game)
  const probe = { frames: [], steps: 0, offLastStep: () => apart(read(), last) }
  let [before, last] = [read(), read()]
  let inHook = last
  let shown = last
  game.onUpdate(() => {
    ;[before, last] = [last, read()]
    probe.steps += 1
  })
  game.onFrame(() => {
    inHook = read()
  })
  const record = () => {
    // It has not seen the two steps such a frame stands between.
    if (probe.steps < 2) return
    const fraction = game.stepFraction
    const drawn = read()
    probe.frames.push({
      steps: probe.steps, x: drawn.player.position.x, screen: game.worldToScreen(drawn.player.position),
      walked: before.player.position.distanceTo(last.player.position), turned: before.player.quaternion.angleTo(last.player.quaternion),
      posed: bent(shown, drawn),
      drift: apart(drawn, between(before, last, fraction)), offLastStep: apart(inHook, last),
    })
    shown = drawn
  }
  const render = renderer.render.bind(renderer)
  renderer.render = (scene, camera) => {
    if (scene === game.scene && camera === game.camera) record()
    return render(scene, camera)
  }
  game.time.scale = timeScale
  globalThis.__probe = probe
}

/** Whether the Player has walked for that many frames and steps. */
function hasWalked({ frames, steps, moving }) {
  const walk = globalThis.__probe.frames.filter(({ walked }) => walked > moving)
  return walk.length >= frames && walk.at(-1).steps - walk[0].steps >= steps
}

/** What the probe saw, and how far from the last step the game reads things now, between two frames. */
function probed() {
  const { frames, offLastStep } = globalThis.__probe
  return { backend: globalThis.__waica.game.backend, frames, offLastStep: offLastStep() }
}

const spreadOf = (values) => Math.max(...values) - Math.min(...values)

/** Every frame of the walk is between its two steps, bones included, the Player's place on the screen holds, and the game reads the exact places. */
function assertWalk({ frames, offLastStep }) {
  const walk = frames.filter(({ walked }) => walked > MOVING)
  // Each frame that ran no step, after the one before it.
  const stepless = walk.slice(1).map((frame, index) => [walk[index], frame]).filter(([previous, frame]) => previous.steps === frame.steps)
  const measured = {
    frames: walk.length,
    steps: walk.at(-1).steps - walk[0].steps,
    // The ones that drew the Player further on, and in another pose.
    betweenSteps: stepless.filter(([previous, frame]) => frame.x > previous.x).length,
    betweenPoses: stepless.filter(([, { posed }]) => posed > POSING).length,
    turning: frames.filter(({ turned }) => turned > MOVING).length,
    drift: Math.max(...frames.map(({ drift }) => drift)),
    screenDrift: Math.max(spreadOf(walk.map(({ screen }) => screen.x)), spreadOf(walk.map(({ screen }) => screen.y))),
    offLastStep: Math.max(offLastStep, ...frames.map((frame) => frame.offLastStep)),
  }
  const detail = JSON.stringify(measured)
  assert.ok(measured.betweenSteps > 0, `the Player must move in frames that run no step; ${detail}`)
  assert.ok(measured.betweenPoses > 0, `the Player's bones must move in frames that run no step; ${detail}`)
  assert.ok(measured.turning > 0, `the Player must turn toward where it walks, or its rotation proves nothing; ${detail}`)
  assert.ok(measured.drift <= MAX_DRIFT, `each frame must draw the Player, its bones and the camera between the last two steps, at stepFraction; ${detail}`)
  assert.ok(measured.screenDrift <= MAX_SCREEN_DRIFT, `the Player must stand still on the screen while the camera follows it; ${detail}`)
  assert.ok(measured.offLastStep <= MAX_DRIFT, `the game must read the last step exactly, in onFrame and after the draw; ${detail}`)
  return measured
}

/** Walks the Player to the right in a page of its own and checks what each frame drew. */
async function walkInBrowser({ playwright, chrome, renderLeg, url }) {
  const browser = await playwright.chromium.launch({ executablePath: chrome.executablePath, headless: true, args: renderLeg?.chromeArgs ?? [] })
  try {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    await page.addInitScript(installPoses)
    await page.goto(url)
    // Time enough for the Player to land where it spawns.
    await page.waitForFunction(() => globalThis.__waica?.game.time.now > 0.5, null, { timeout: TIMEOUT_MS })
    await page.evaluate(installProbe, TIME_SCALE)
    await page.keyboard.down('KeyD')
    await page.waitForFunction(hasWalked, { ...WALK, moving: MOVING }, { timeout: TIMEOUT_MS })
    const { backend, ...seen } = await page.evaluate(probed)
    await page.keyboard.up('KeyD')
    if (renderLeg) assert.equal(backend, renderLeg.backend, `the page must draw through ${renderLeg.backend}`)
    assert.deepEqual(pageErrors, [], 'the page must raise no error')
    return { backend, ...assertWalk(seen) }
  } finally {
    await browser.close()
  }
}

/** The whole check, on the third-person leg's own Project, whose files it leaves as they were. */
export async function exerciseInterpolation({ project, viteBin, chrome, playwright, renderLeg }) {
  const restores = [await rewriteScene(project, SCENE, quietYard)]
  try {
    restores.push(await exposeGame(project))
    const server = await serveProject(project, viteBin)
    try {
      return await walkInBrowser({ playwright, chrome, renderLeg, url: server.resolvedUrls.local[0] })
    } finally {
      await server.close()
    }
  } finally {
    for (const restore of restores) await restore()
  }
}
