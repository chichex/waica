// Issue #488, ADR 0080: what it takes to load a 3D scene again, in the third-person leg's
// own Project. The demo and its individual render features use the WebGL2 counters. The
// demo restarts after every skeleton was destroyed, which are all that shows their glb, and
// compiles no shader and links no program, up to and past the moment the engine frees what a
// replaced scene left; its first load is the control. After many restarts no more geometries,
// textures and programs are alive than after the first. Then a small scene for each part of a
// 3D scene that has shaders restarts too, and one gives way to another with the same lights,
// shapes and glb. Every scene has a floor and a box, so each part must first compile a shader
// that no part before it did: that shows it was drawn. The page opens the Project without the
// Runtime Bridge, as a player does. The many-light case (#491) also runs on WebGPU.
import assert from 'node:assert/strict'
import { countGpuCalls, inFreshPage, serveProject } from './runtime-e2e-asset-prepare.mjs'
import { columnsPng } from './runtime-e2e-png.mjs'
import { exposeGame } from './runtime-e2e-third-person-interpolation.mjs'
import { SCENE } from './runtime-e2e-third-person-play.mjs'
import { assertManyLights, countWebGpuCalls, restartManyLights } from './runtime-e2e-third-person-restart-lights.mjs'

// For the test of what it asks: packages/mcp/src/runtime-e2e-third-person-restart.test.ts.
export { assertManyLights }
// The respawn group runs it beside the restart: a scene never drawn, compiled before it shows (issue #550).
export { exerciseCompile } from './runtime-e2e-third-person-compile.mjs'

const VIEWPORT = { width: 320, height: 180 }
/** Simulation Steps a scene plays before it counts as settled: past the 60 after which the engine frees what the one before left. */
const SETTLE_STEPS = 80
/** Steps the first load of a part plays: its emitters have emitted by then. */
const WARM_STEPS = 20
const RESTARTS = 6
/** Longer than any run in the page takes on SwiftShader; one that never settles fails here. */
const TIMEOUT_MS = 180_000
/** What compiling a program costs. */
const COSTS = ['compiles', 'links']

const entity = (name, position, component) => ({ name, position, components: [component] })
const model = (props) => ({ type: 'Model', props })
const box = (name, position, color) => entity(name, position, model({ shape: 'box', color }))
const knight = (position) => entity('Knight', position, model({ src: 'src/art/knight.glb' }))
/** One light of each kind: the Sun, a lamp and a spot. */
const lights = (intensity, x) => [
  entity('Sun', [0, 0, 0], { type: 'Sun', props: { direction: [-0.5, -1, -0.35], intensity } }),
  entity('Lamp', [x, 3, 2], { type: 'PointLight', props: { intensity: 10 * intensity, distance: 12 } }),
  entity('Spot', [-x, 5, 0], { type: 'SpotLight', props: { intensity: 30 * intensity, distance: 12, angle: 35, direction: [0, -1, 0] } }),
]
const sparks = (name, x, blend) =>
  entity(name, [x, 1, 2], { type: 'ParticleEmitter3D', props: { rate: 30, lifetime: 0.5, velocity: [0, 1, 0], width: 0.3, height: 0.3, blend } })

/** A floor and a box under a camera and a dim Ambient Light, with no shadows, and what each part adds to them. */
const sceneOf = (entities, { lighting, ...render } = {}) => ({
  waicaScene: 3,
  render: { space: '3d', shadows: { quality: 'off' }, ...render, lighting: { ambient: { intensity: 0.5 }, ...lighting } },
  camera: { kind: 'perspective', position: [0, 3, 9], target: [0, 1, 0], fov: 50 },
  entities: [
    { ...entity('Floor', [0, 0, 0], model({ shape: 'plane', color: 0x808080 })), scale: [12, 1, 12] },
    box('Box', [0, 1, 0], 0x4080c0),
    ...entities,
  ],
})

const localLamp = (index) => entity(`Local ${index}`, [index - 5, 2, 0], { type: 'PointLight', props: { intensity: 8, distance: 4 } })
const RANGE_SCENES = {
  scene: sceneOf(Array.from({ length: 10 }, (_, i) => localLamp(i))),
  next: sceneOf(Array.from({ length: 10 }, (_, i) => ({ ...localLamp(i), position: [i - 3, 2, -1] }))),
}

const COPIES = [-3, -1.5, 1.5, 3].map((x) => `${x} 0.5 1 0 0 0 1 1 1`).join(';')
const SKY = `data:image/png;base64,${columnsPng({ width: 64, height: 32 }, (x) => [2 * x, 80, 160]).toString('base64')}`

/**
 * Every part, with the scene that loads first and, where it is not the same again, the one that takes its place. In this
 * order each one compiles a shader of its own: `shadows` has the lights of `lights`, and `maxLights` those of `shadows`.
 * `fog` has them too: its uniforms outlive the scene, and must come before those of a shadow in the first load as well.
 * `post` leaves out hdr and bloom, whose pass lives as long as the Game: the demo compiled it as it started, and its own
 * restart covers it.
 */
const PARTS = {
  shapes: { scene: sceneOf([]) },
  glb: { scene: sceneOf([knight([2, 0, 0]), entity('Wall', [0, 0, -3], model({ src: 'src/art/dungeon-wall.glb' }))]) },
  copies: { scene: sceneOf([entity('Copies', [0, 0, 0], model({ shape: 'box', color: 0xc08040, copies: COPIES }))]) },
  lights: { scene: sceneOf(lights(1, -2)) },
  shadows: { scene: sceneOf(lights(1, -2), { shadows: { quality: 'medium' } }) },
  maxLights: { scene: sceneOf(lights(1, -2), { shadows: { quality: 'medium', maxLights: 1 } }) },
  particles: { scene: sceneOf([sparks('Dust', -1, 'normal'), sparks('Sparks', 1, 'additive')]) },
  environment: { scene: sceneOf([], { lighting: { environment: {} } }) },
  sky: { scene: sceneOf([], { lighting: { sky: { image: SKY } } }) },
  fog: { scene: sceneOf(lights(1, -2), { shadows: { quality: 'medium' }, lighting: { fog: { near: 5, far: 30 } } }) },
  occlusion: { scene: sceneOf([], { post: { ambientOcclusion: {} } }) },
  post: { scene: sceneOf([], { post: { vignette: { intensity: 0.5, radius: 0.5 } } }) },
  'another scene': {
    scene: sceneOf([knight([2, 0, 0]), ...lights(1, -2)], { shadows: { quality: 'medium' } }),
    next: sceneOf([box('Crate', [-2, 0.5, 1], 0xc04040), knight([-3, 0, 1]), ...lights(0.5, 3)], { shadows: { quality: 'medium' } }),
  },
}

// The functions down to `restartParts` run in the page, serialized by Playwright: each reads
// only its argument and the globals the init scripts and the Project's main.ts set.

/** Before the page's own scripts: `__shaders`, the source of each shader compiled so far. */
function recordShaders() {
  const prototype = globalThis.WebGL2RenderingContext.prototype
  const original = prototype.shaderSource
  globalThis.__shaders = []
  prototype.shaderSource = function recorded(shader, source) {
    globalThis.__shaders.push(source)
    return original.call(this, shader, source)
  }
}

/** Before the page's own scripts: `__play`, how the runs below wait for the Project's Game. */
function installPlay() {
  globalThis.__play = {
    /** Resolves once `steps` Simulation Steps ran and the frame of the last one was drawn. */
    stepped: (game, steps) => new Promise((resolve) => {
      let left = steps
      const off = game.onUpdate(() => {
        left -= 1
        if (left > 0) return
        off()
        resolve()
      })
    }),
    watchLights(renderer, readFloor) {
      const backend = renderer.backend
      const draw = backend.draw
      const variants = new Set()
      backend.draw = function observed(object, info) {
        if (object.object.parent === readFloor()) {
          variants.add(object.pipeline.fragmentProgram.code.includes('waicaLocalLightRange') ? 'range' : 'native')
        }
        return draw.call(this, object, info)
      }
      return () => { const result = [...variants]; variants.clear(); return result }
    },
    /** The milliseconds that `work` and the two frames drawn after it take. */
    async twoFrames(game, work) {
      const from = globalThis.performance.now()
      work()
      for (let frame = 0; frame < 2; frame += 1) {
        // The hook runs before the draw, and what waits for a promise after the whole frame.
        await new Promise((resolve) => {
          const off = game.onFrame(() => {
            off()
            resolve()
          })
        })
      }
      return Math.round(globalThis.performance.now() - from)
    },
  }
}

/** Destroys every skeleton of the demo, restarts it, and counts the calls from its load until it has settled. */
async function restartDemo({ scene, steps }) {
  const { __gpuCalls: calls, __play: play, __waica: { game } } = globalThis
  const skeletons = () => game.entities.filter(({ name }) => name.startsWith('Skeleton '))
  await play.stepped(game, 2 * steps)
  const booted = calls.take()
  const shown = skeletons()
  for (const skeleton of shown) skeleton.destroy()
  await play.stepped(game, 10)
  const left = skeletons().length
  const normal = await play.twoFrames(game, () => {})
  calls.take()
  const restart = await play.twoFrames(game, () => game.loadSceneByName(scene))
  await play.stepped(game, steps)
  return {
    backend: game.backend, booted, restarted: calls.take(),
    skeletons: { shown: shown.length, left, back: skeletons().length }, twoFramesMs: { normal, restart },
  }
}

/** What is alive after one restart of the demo, after `restarts` of them, and with no scene, and the calls of all but the first. */
async function restartMany({ scene, restarts, steps }) {
  const { __gpuCalls: calls, __play: play, __waica: { game } } = globalThis
  const alive = () => ({ ...calls.alive(), geometries: game.renderer.info.memory.geometries })
  const restart = async () => {
    game.loadSceneByName(scene)
    await play.stepped(game, steps)
    return alive()
  }
  await play.stepped(game, 2 * steps)
  const once = await restart()
  calls.take()
  for (let count = 2; count < restarts; count += 1) await restart()
  const many = await restart()
  const again = calls.take()
  game.unloadScene()
  await play.stepped(game, 2)
  return { backend: game.backend, once, many, again, unloaded: alive() }
}

/** For each part, the calls of its first load, with nothing left of the part before, how many of its shaders no part before it compiled, and the calls of the load that replaces it. */
async function restartParts({ parts, warm, steps }) {
  const { __gpuCalls: calls, __play: play, __shaders: shaders, __waica: { game } } = globalThis
  await play.stepped(game, 2)
  const { registry } = game
  const load = async (name, played) => {
    calls.take()
    game.loadSceneByName(name)
    // Four steps for each frame at 60 Hz: the frames are what costs.
    game.time.scale = 4
    await game.assets.ready()
    await play.stepped(game, played)
    return calls.take()
  }
  const costs = {}
  const seen = new Set()
  for (const [part, { scene, next = scene }] of Object.entries(parts)) {
    game.unloadScene()
    game.registerSceneCatalog({ scenes: { scene, next }, registry })
    shaders.length = 0
    const first = await load('scene', warm)
    const before = seen.size
    for (const source of shaders) seen.add(source)
    costs[part] = { first, own: seen.size - before, replaced: await load('next', steps) }
  }
  return { backend: game.backend, failed: game.assets.status.failed, costs }
}

/** The demo restarts with no program compiled, the skeletons' included, which its first load did compile. */
export function assertDemo(result) {
  const { backend, booted, restarted, skeletons } = result
  const detail = JSON.stringify(result)
  assert.equal(backend, 'webgl2', `demo: the counts are of WebGL2 calls; ${detail}`)
  assert.ok(skeletons.shown > 0 && skeletons.left === 0, `demo: every skeleton must be gone before the restart; ${detail}`)
  assert.equal(skeletons.back, skeletons.shown, `demo: every skeleton must be back after the restart; ${detail}`)
  for (const cost of COSTS) {
    assert.ok(booted[cost] > 0, `demo: its first load must have ${cost}, or the count proves nothing; ${detail}`)
    assert.equal(restarted[cost], 0, `demo: a restart must have no ${cost}; ${detail}`)
  }
}

/** Many restarts leave no more alive than one. They may leave fewer programs: those the first load alone used go at the second. */
export function assertNothingGrows(result) {
  const { backend, once, many, again, unloaded } = result
  const detail = JSON.stringify(result)
  assert.equal(backend, 'webgl2', `many restarts: the counts are of WebGL2 calls; ${detail}`)
  for (const kind of ['geometries', 'textures', 'programs']) {
    assert.ok(many[kind] <= once[kind], `many restarts must leave no more ${kind} than one; ${detail}`)
  }
  for (const cost of COSTS) assert.equal(again[cost], 0, `many restarts: none after the first may have ${cost}; ${detail}`)
  for (const kind of ['geometries', 'textures', 'programs']) {
    assert.ok(unloaded[kind] < many[kind], `many restarts: unloadScene() must free ${kind}, or nothing shows that the count sees them go; ${detail}`)
  }
}

/** Each part compiles when it first loads, a shader of its own included, and nothing when a scene with the same takes its place. */
export function assertParts(result) {
  const { backend, failed, costs } = result
  const detail = JSON.stringify(result)
  assert.equal(backend, 'webgl2', `parts: the counts are of WebGL2 calls; ${detail}`)
  assert.equal(failed, 0, `parts: every file must load; ${detail}`)
  for (const [part, { first, own, replaced }] of Object.entries(costs)) {
    assert.ok(own > 0, `${part}: its first load must compile a shader that no part before it did, or nothing shows that it was drawn; ${detail}`)
    for (const cost of COSTS) {
      assert.ok(first[cost] > 0, `${part}: its first load must have ${cost}, or the count proves nothing; ${detail}`)
      assert.equal(replaced[cost], 0, `${part}: the scene that takes its place must have no ${cost}; ${detail}`)
    }
  }
}

/** Every case, each in a fresh load of the page, and what it measured. */
async function restartInBrowser({ playwright, chrome, renderLeg, url }) {
  const browser = await playwright.chromium.launch({ executablePath: chrome.executablePath, headless: true, args: renderLeg?.chromeArgs ?? [] })
  try {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error' && /shader|pipeline/i.test(message.text())) pageErrors.push(message.text())
    })
    const backend = renderLeg?.backend ?? 'webgl2'
    const scripts = backend === 'webgpu' ? [countWebGpuCalls] : [countGpuCalls, recordShaders]
    for (const script of [...scripts, installPlay]) await page.addInitScript(script)
    // Vite may reload the page the first time, once it finds what the Project imports late.
    await page.goto(url)
    await page.waitForFunction(() => globalThis.__waica?.game.time.now > 0, null, { timeout: TIMEOUT_MS })
    const inPage = (run, argument) => inFreshPage({ page, url, timeoutMs: TIMEOUT_MS }, run, argument)
    const manyLights = await inPage(restartManyLights, { scenes: RANGE_SCENES, lamp: localLamp(9), steps: SETTLE_STEPS })
    assertManyLights(manyLights, backend)
    const legacy = backend === 'webgl2' ? await restartLegacy(inPage) : {}
    assert.deepEqual(pageErrors, [], 'the page must raise no error')
    return { ...legacy, manyLights }
  } finally {
    await browser.close()
  }
}

async function restartLegacy(inPage) {
  const demo = await inPage(restartDemo, { scene: SCENE, steps: SETTLE_STEPS })
  assertDemo(demo)
  const alive = await inPage(restartMany, { scene: SCENE, restarts: RESTARTS, steps: SETTLE_STEPS })
  assertNothingGrows(alive)
  const parts = await inPage(restartParts, { parts: PARTS, warm: WARM_STEPS, steps: SETTLE_STEPS })
  assertParts(parts)
  return { demo, alive, parts: parts.costs }
}

/** The whole check, on the third-person leg's own Project, whose files it leaves as they were. */
export async function exerciseRestart({ project, viteBin, chrome, playwright, renderLeg }) {
  const restore = await exposeGame(project)
  try {
    const server = await serveProject(project, viteBin)
    try {
      return await restartInBrowser({ playwright, chrome, renderLeg, url: server.resolvedUrls.local[0] })
    } finally {
      await server.close()
    }
  } finally {
    await restore()
  }
}
