// Issue #491: observe actual draws and native compilation calls on both backends.
import assert from 'node:assert/strict'

/** Count native WebGPU shader module and render pipeline creations, not just generated WGSL. */
export function countWebGpuCalls() {
  const prototype = globalThis.GPUDevice.prototype
  let counts = { compiles: 0, links: 0 }
  const methods = { createShaderModule: 'compiles', createRenderPipeline: 'links', createRenderPipelineAsync: 'links' }
  for (const [method, counter] of Object.entries(methods)) {
    const original = prototype[method]
    prototype[method] = function counted(...args) {
      counts[counter] += 1
      return original.apply(this, args)
    }
  }
  globalThis.__gpuCalls = { take() { const result = counts; counts = { compiles: 0, links: 0 }; return result } }
}

/** Warm both list sizes, then switch between them without rebuilding either. Runs in the browser. */
export async function restartManyLights({ scenes, lamp, steps }) {
  const { __gpuCalls: calls, __play: play, __waica: { game } } = globalThis
  const { renderer, registry } = game
  const variants = play.watchLights(renderer, () => game.find('Floor')?.components[0].root)
  const alive = () => ({ geometries: renderer.info.memory.geometries, pipelines: renderer._pipelines.caches.size })
  const draw = async (work, frames = 2) => {
    calls.take()
    variants()
    work()
    await play.stepped(game, frames)
    return { calls: calls.take(), variants: variants() }
  }
  const load = (name) => draw(() => { game.loadSceneByName(name); game.time.scale = 4 }, steps)
  game.unloadScene()
  game.registerSceneCatalog({ scenes, registry })
  const first = await load('scene')
  const restart = await load('scene')
  const once = alive()
  const replacement = await load('next')
  const replacedAgain = await load('scene')
  const many = alive()
  let last = game.find(lamp.name)
  const Type = last.components[0].constructor
  const change = await draw(() => { last.position.x += 3; last.get(Type).intensity = 0; last.get(Type).distance = 0 })
  const crossings = []
  for (let index = 0; index < 3; index += 1) {
    crossings.push(await draw(() => last.destroy()))
    crossings.push(await draw(() => {
      last = game.spawn(lamp.name)
      last.position.set(...lamp.position)
      last.add(Type, lamp.components[0].props)
    }))
  }
  game.unloadScene()
  await play.stepped(game, 2)
  return { backend: game.backend, first, restart, replacement, replacedAgain, change, crossings, once, many, unloaded: alive() }
}

/** `compiles`: true when the draw must compile, false when it must not, null when it may. */
function assertLightDraw({ name, step }, variant, compiles) {
  const detail = `${name}: ${JSON.stringify(step)}`
  assert.deepEqual(step.variants, [variant], `floor must draw only with the ${variant} shader; ${detail}`)
  for (const cost of ['compiles', 'links']) {
    if (compiles === null) continue
    if (compiles) assert.ok(step.calls[cost] > 0, `the first draw must have ${cost}; ${detail}`)
    else assert.equal(step.calls[cost], 0, `a warmed draw must have no ${cost}; ${detail}`)
  }
}

export function assertManyLights(result, backend) {
  assert.equal(result.backend, backend)
  assertLightDraw({ name: 'first', step: result.first }, 'range', true)
  for (const name of ['restart', 'replacement', 'replacedAgain', 'change']) assertLightDraw({ name, step: result[name] }, 'range', false)
  // The first time on each side may compile, as adding a light does without this: three writes the uniforms of a light that comes late after the rest. After that, neither side does.
  for (const [index, step] of result.crossings.entries()) assertLightDraw({ name: `crossing ${index}`, step }, index % 2 === 0 ? 'native' : 'range', index < 2 ? null : false)
  for (const kind of ['geometries', 'pipelines']) {
    assert.ok(result.many[kind] <= result.once[kind], `equivalent replacements must not accumulate ${kind}`)
    assert.ok(result.unloaded[kind] < result.many[kind], `unloadScene must free ${kind}`)
  }
}
