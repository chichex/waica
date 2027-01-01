// Issue #550, ADR 0089: what the first frames of a 3D scene cost when it was compiled before it was shown, in the
// third-person leg's own Project and on WebGL2 alone. A Game leaves a small interior for an exterior it never drew, with
// a Sun and a lamp that cast shadows, fog, a sky, an Environment Light and an ambient occlusion, once straight to the
// canvas, once in high dynamic range with bloom, once with depth of field and once with a puddle that reflects two of its
// things (issue #553). With loadSceneCompiled the first frames create no program but those written down here; with loadSceneByName, the control, they do. A restart after either
// still links three lit shaders again, each an earlier one with `cameraWorldMatrix` in another place of a uniform block:
// the compiled run must link no more than the control, and nothing else. Every load is a fresh page, opened without the
// Runtime Bridge, as a player does. It also reports the longest block of the page and each one over 100 ms, during the
// wait apart from during the first frames: a block is a long task, which the browser tells from 50 ms up. The page must
// raise no error and log none, and the puddle's reflection must have been drawn during the wait (issue #555).
import assert from 'node:assert/strict'
import { inFreshPage, serveProject } from './runtime-e2e-asset-prepare.mjs'
import { columnsPng } from './runtime-e2e-png.mjs'
import { exposeGame } from './runtime-e2e-third-person-interpolation.mjs'
import { writePuddleReflection } from './runtime-e2e-third-person-reflection.mjs'

/**
 * The programs the first frames of a compiled scene may still create, as `{ part, why }`: `part` is a piece of the
 * shader source that names the program. None so far.
 */
export const WRITTEN_DOWN = []

const VIEWPORT = { width: 320, height: 180 }
const TIMEOUT_MS = 180_000
/** The frames drawn after the change whose programs are counted. */
const FIRST_FRAMES = 3
/** Simulation Steps the interior plays, and the exterior before it restarts: past the 60 that free what was replaced. */
const WARM_STEPS = 20
const SETTLE_STEPS = 80

const entity = (name, position, component) => ({ name, position, components: [component] })
const model = (props) => ({ type: 'Model', props })
const box = (name, position, color) => entity(name, position, model({ shape: 'box', color }))
const floor = { ...entity('Floor', [0, 0, 0], model({ shape: 'plane', color: 0x808080 })), scale: [12, 1, 12] }
const lamp = entity('Lamp', [2, 3, 2], { type: 'PointLight', props: { intensity: 10, distance: 12 } })

const sceneOf = (entities, render) => ({
  waicaScene: 3,
  render: { space: '3d', shadows: { quality: 'medium' }, ...render },
  camera: { kind: 'perspective', position: [0, 3, 9], target: [0, 1, 0], fov: 50 },
  entities: [floor, box('Box', [0, 1, 0], 0x4080c0), ...entities],
})

const INTERIOR = sceneOf([lamp], { lighting: { ambient: { intensity: 0.5 } } })
const SKY = `data:image/png;base64,${columnsPng({ width: 64, height: 32 }, (x) => [2 * x, 80, 160]).toString('base64')}`
const OUTSIDE = {
  ambient: { intensity: 0.3 },
  fog: { near: 5, far: 30 },
  sky: { image: SKY },
  environment: {},
}

/** In view in front of the camera, and listed last: it takes what it reflects as the scene loads. */
const PUDDLE = {
  name: 'Puddle',
  position: [0, 0.01, 2],
  components: [model({ shape: 'plane', size: 4 }), { type: 'PuddleReflection', props: { chosen: ['Knight', 'Crate'] } }],
}

const exterior = (post, more = []) =>
  sceneOf(
    [
      entity('Sun', [0, 0, 0], { type: 'Sun', props: { direction: [-0.5, -1, -0.35] } }),
      lamp,
      entity('Knight', [2, 0, 0], model({ src: 'src/art/knight.glb' })),
      box('Crate', [-2, 0.5, 1], 0xc04040),
      ...more,
    ],
    { lighting: OUTSIDE, post: { ambientOcclusion: {}, ...post } },
  )

const VARIANTS = {
  canvas: exterior({}),
  bloom: exterior({ hdr: true, bloom: {} }),
  depthOfField: exterior({ depthOfField: { focusDistance: 9 } }),
  reflection: exterior({}, [PUDDLE]),
}

// The functions down to `enterExterior` run in the page, serialized by Playwright: each reads only its argument and the
// globals the init scripts and the Project's main.ts set.

/** Before the page's own scripts: `__programs`, the shader sources of each program linked since the last take(). */
function recordPrograms() {
  const prototype = globalThis.WebGL2RenderingContext.prototype
  const sources = new WeakMap()
  const attached = new WeakMap()
  let linked = []
  const wrap = (method, note) => {
    const original = prototype[method]
    prototype[method] = function noted(...args) {
      note(...args)
      return original.apply(this, args)
    }
  }
  wrap('shaderSource', (shader, source) => sources.set(shader, source))
  wrap('attachShader', (program, shader) => attached.set(program, [...(attached.get(program) ?? []), sources.get(shader)]))
  wrap('linkProgram', (program) => linked.push((attached.get(program) ?? []).join('\n')))
  globalThis.__programs = {
    take() {
      const taken = linked
      linked = []
      return taken
    },
  }
}

/** Before the page's own scripts: `__blocks`, the long tasks since the last take(), and how a run waits for the Game. */
function recordBlocks() {
  const seen = []
  const observer = new globalThis.PerformanceObserver((list) => seen.push(...list.getEntries()))
  observer.observe({ type: 'longtask' })
  globalThis.__blocks = {
    take() {
      seen.push(...observer.takeRecords())
      return seen.splice(0).map(({ startTime, duration }) => ({ startTime, ms: Math.round(duration) }))
    },
  }
  globalThis.__wait = {
    /** Resolves once `count` frames were drawn: the hook runs before the draw, and what waits after the whole frame. */
    async frames(game, count) {
      for (let frame = 0; frame < count; frame += 1) {
        await new Promise((resolve) => {
          const off = game.onFrame(() => {
            off()
            resolve()
          })
        })
      }
    },
    steps: (game, count) => new Promise((resolve) => {
      let left = count
      const off = game.onUpdate(() => {
        left -= 1
        if (left > 0) return
        off()
        resolve()
      })
    }),
  }
}

/** Before the page's own scripts: `__reflection`, which sees whether the puddle's reflection was drawn as a scene loads. */
function recordReflection() {
  globalThis.__reflection = {
    /** Runs `load`; what it resolves with, and what there is of the reflection before any visible frame. */
    async during(game, load) {
      // The textures of the targets that a render really draws into: one that is only recorded does not pass here.
      const { renderer } = game
      const { render } = renderer
      const drawnInto = new Set()
      renderer.render = (...args) => {
        drawnInto.add(renderer.getRenderTarget()?.texture)
        return render.apply(renderer, args)
      }
      const shown = await load()
      delete renderer.render
      const puddle = game.find('Puddle')?.components.find((component) => component.constructor.componentName === 'PuddleReflection')
      const reflection = puddle?.reflection
      return { shown, reflected: reflection ? { drawn: drawnInto.has(reflection.node.value) } : null }
    },
  }
}

/** Plays the interior, then goes out with or without compiling ahead, and counts what the first frames cost. */
async function enterExterior({ scenes, compiled, counts }) {
  const { __programs: programs, __blocks: blocks, __wait: wait, __reflection: watch, __waica: { game } } = globalThis
  await game.ready()
  const { registry } = game
  game.unloadScene()
  game.registerSceneCatalog({ scenes, registry })
  game.loadSceneByName('interior')
  await game.assets.ready()
  await wait.steps(game, counts.warm)
  blocks.take()
  const { shown, reflected } = await watch.during(game, () => (compiled ? game.loadSceneCompiled('exterior') : game.loadSceneByName('exterior')))
  const shownAt = globalThis.performance.now()
  const before = programs.take()
  await wait.frames(game, counts.frames)
  const first = programs.take()
  // The long task of the last frame is told once it is over.
  await new Promise((resolve) => setTimeout(resolve, 100))
  const long = blocks.take()
  await wait.steps(game, counts.settle)
  before.push(...first, ...programs.take())
  game.loadSceneByName('exterior')
  await wait.frames(game, 2)
  return {
    backend: game.backend,
    shown,
    reflected,
    programs: first,
    before,
    restarted: programs.take(),
    waitBlocks: long.filter(({ startTime }) => startTime < shownAt).map(({ ms }) => ms),
    frameBlocks: long.filter(({ startTime }) => startTime >= shownAt).map(({ ms }) => ms),
  }
}

const CAMERA_WORLD = /\bmat4\s+cameraWorldMatrix\s*;/

/** The shader with the line of `cameraWorldMatrix` taken to the head of the uniform block that holds it. */
function withoutItsPlace(source) {
  return source.replace(/(\buniform\s+\w+\s*\{)([^}]*)\}/g, (block, head, body) => {
    const lines = body.split('\n')
    const camera = lines.filter((line) => CAMERA_WORLD.test(line))
    return [head, ...camera, ...lines.filter((line) => !CAMERA_WORLD.test(line)), '}'].join('\n')
  })
}

/**
 * Whether a program is an earlier one with `cameraWorldMatrix` in another place of its uniform block, and no other
 * change: what a restart links, with either method (three lit shaders of the scene, whose order depends on what was
 * built before them). The same text linked again is not one: that program was freed.
 */
export function isReordered(source, before) {
  const own = withoutItsPlace(source)
  return !before.includes(source) && before.some((other) => withoutItsPlace(other) === own)
}

/** The puddle of a compiled run has its reflection, and it was drawn during the wait. */
export function assertReflected({ reflected }) {
  assert.deepEqual(reflected, { drawn: true }, 'the reflection of the puddle must exist and have been drawn during the wait')
}

/** The compiled scene creates no program but the written ones, which the control shows the count would have seen. */
export function assertCompiled(result, written = WRITTEN_DOWN) {
  const { backend, compiled, control } = result
  const short = (run) => ({ shown: run.shown, programs: run.programs.length, restarted: run.restarted.length })
  const detail = JSON.stringify({ backend, compiled: short(compiled), control: short(control) })
  assert.equal(backend, 'webgl2', `the counts are of WebGL2 calls; ${detail}`)
  assert.equal(compiled.shown, true, `loadSceneCompiled must resolve true; ${detail}`)
  assert.ok(control.programs.length > 0, `loadSceneByName must create programs in its first frames, or the count proves nothing; ${detail}`)
  const other = compiled.programs.filter((source) => !written.some(({ part }) => source.includes(part)))
  assert.equal(other.length, 0, `the first frames of a compiled scene must create no program but those written down; ${detail}\n${other[0]?.slice(0, 6000)}`)
  assert.ok(compiled.restarted.length <= control.restarted.length, `a restart after it must create no more programs than after the control; ${detail}`)
  const unnamed = compiled.restarted.filter((source) => !isReordered(source, compiled.before))
  assert.equal(unnamed.length, 0, `a restart may only link an earlier program with its lines in another order; ${detail}\n${unnamed[0]?.slice(0, 6000)}`)
}

/** The longest block, and each one over 100 ms. */
const blocksOf = (blocks) => ({ longestMs: Math.max(0, ...blocks), over100Ms: blocks.filter((ms) => ms > 100) })

/** What the run says of one variant: its counts and its blocks, without the shader sources. */
const reportOf = ({ compiled, control }) => ({
  compiled: {
    programs: compiled.programs.length,
    restarted: compiled.restarted.length,
    wait: blocksOf(compiled.waitBlocks),
    firstFrames: blocksOf(compiled.frameBlocks),
  },
  control: {
    programs: control.programs.length,
    restarted: control.restarted.length,
    load: blocksOf(control.waitBlocks),
    firstFrames: blocksOf(control.frameBlocks),
  },
})

/** Each variant with each method, in a fresh page. */
async function compareInPage(stage) {
  const counts = { warm: WARM_STEPS, settle: SETTLE_STEPS, frames: FIRST_FRAMES }
  const report = {}
  for (const [name, scene] of Object.entries(VARIANTS)) {
    const scenes = { interior: INTERIOR, exterior: scene }
    const compiled = await inFreshPage(stage, enterExterior, { scenes, compiled: true, counts })
    const control = await inFreshPage(stage, enterExterior, { scenes, compiled: false, counts })
    const result = { backend: compiled.backend, compiled, control }
    // Printed before it is judged: a run that fails still says what it measured.
    report[name] = reportOf(result)
    console.log(`compiled scene, ${name}: ${JSON.stringify(report[name])}`)
    assertCompiled(result)
    if (name === 'reflection') assertReflected(compiled)
  }
  return report
}

async function compareInBrowser({ playwright, chrome, renderLeg, url }) {
  const browser = await playwright.chromium.launch({ executablePath: chrome.executablePath, headless: true, args: renderLeg?.chromeArgs ?? [] })
  try {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 })
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    page.on('console', (message) => {
      // A favicon that the Project does not have is the browser's complaint, not a `console.error`.
      if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) pageErrors.push(message.text())
    })
    for (const script of [recordPrograms, recordBlocks, recordReflection]) await page.addInitScript(script)
    // Vite may reload the page the first time, once it finds what the Project imports late.
    await page.goto(url)
    await page.waitForFunction(() => globalThis.__waica?.game.time.now > 0, null, { timeout: TIMEOUT_MS })
    const report = await compareInPage({ page, url, timeoutMs: TIMEOUT_MS })
    assert.deepEqual(pageErrors, [], 'the page must raise no error and log none')
    return report
  } finally {
    await browser.close()
  }
}

/** The whole check, on the third-person leg's own Project, whose files it leaves as they were. */
export async function exerciseCompile({ project, viteBin, chrome, playwright, renderLeg }) {
  if (renderLeg && renderLeg.backend !== 'webgl2') return { skipped: `on ${renderLeg.backend}: it counts WebGL2 calls` }
  const restore = await exposeGame(project)
  const removeReflection = await writePuddleReflection(project)
  try {
    const server = await serveProject(project, viteBin)
    try {
      return await compareInBrowser({ playwright, chrome, renderLeg, url: server.resolvedUrls.local[0] })
    } finally {
      await server.close()
    }
  } finally {
    await removeReflection()
    await restore()
  }
}
