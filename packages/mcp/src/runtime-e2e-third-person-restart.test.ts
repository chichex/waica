import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Runs one expression over the exports of the leg's 3D restart script, in native Node, as the e2e does: its value or the error it throws. */
function evaluate(expression: string): unknown {
  const script = `
    import * as restart from './scripts/runtime-e2e-third-person-restart.mjs';
    let result;
    try { result = { value: await ${expression} }; } catch (error) { result = { error: error.message }; }
    console.log(JSON.stringify(result));
  `
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
  }))
}

function failure(message: string): { error: unknown } {
  return { error: expect.stringContaining(message) as unknown }
}

const NONE = { uploads: 0, compiles: 0, links: 0, freed: 0 }
const WORK = { uploads: 9, compiles: 20, links: 10, freed: 0 }

it('wants the demo to restart with no program compiled, once every skeleton was gone', () => {
  const good = { backend: 'webgl2', booted: WORK, restarted: NONE, skeletons: { shown: 3, left: 0, back: 3 } }
  const demo = (change: object): unknown => evaluate(`restart.assertDemo(${JSON.stringify({ ...good, ...change })})`)
  expect(demo({})).toEqual({})
  // An image that uploads again is not what this counts.
  expect(demo({ restarted: { ...NONE, uploads: 2 } })).toEqual({})
  for (const cost of ['compiles', 'links']) {
    expect(demo({ restarted: { ...NONE, [cost]: 1 } })).toMatchObject(failure(`a restart must have no ${cost}`))
    expect(demo({ booted: { ...WORK, [cost]: 0 } })).toMatchObject(failure(`must have ${cost}, or the count proves nothing`))
  }
  expect(demo({ skeletons: { shown: 3, left: 1, back: 3 } })).toMatchObject(failure('must be gone before the restart'))
  expect(demo({ skeletons: { shown: 0, left: 0, back: 0 } })).toMatchObject(failure('must be gone before the restart'))
  expect(demo({ skeletons: { shown: 3, left: 0, back: 2 } })).toMatchObject(failure('must be back after the restart'))
  expect(demo({ backend: 'webgpu' })).toMatchObject(failure('the counts are of WebGL2 calls'))
})

it('wants many restarts to leave no more alive than one, by a count that sees things go', () => {
  const once = { geometries: 30, textures: 20, programs: 12 }
  const good = { backend: 'webgl2', once, many: once, again: NONE, unloaded: { geometries: 18, textures: 12, programs: 4 } }
  const alive = (change: object): unknown => evaluate(`restart.assertNothingGrows(${JSON.stringify({ ...good, ...change })})`)
  expect(alive({})).toEqual({})
  expect(alive({ many: { ...once, programs: 11 } })).toEqual({})
  for (const kind of ['geometries', 'textures', 'programs'] as const) {
    expect(alive({ many: { ...once, [kind]: once[kind] + 1 } })).toMatchObject(failure(`must leave no more ${kind} than one`))
  }
  expect(alive({ unloaded: once })).toMatchObject(failure('unloadScene() must free geometries'))
  expect(alive({ unloaded: { ...good.unloaded, textures: once.textures } })).toMatchObject(failure('unloadScene() must free textures'))
  expect(alive({ again: { ...NONE, compiles: 1 } })).toMatchObject(failure('none after the first may have compiles'))
})

it('wants each part to compile a shader of its own when it first loads, and nothing again', () => {
  const parts = (costs: object, change: object = {}): unknown =>
    evaluate(`restart.assertParts(${JSON.stringify({ backend: 'webgl2', failed: 0, costs, ...change })})`)
  const good = { first: WORK, own: 2, replaced: NONE }
  expect(parts({ glb: good, fog: good })).toEqual({})
  expect(parts({ glb: good, fog: { ...good, replaced: { ...NONE, links: 1 } } })).toMatchObject(failure('fog: the scene that takes its place must have no links'))
  expect(parts({ glb: { ...good, first: NONE }, fog: good })).toMatchObject(failure('glb: its first load must have compiles'))
  // The floor and the box of its scene compile all the same when the part itself is not drawn.
  expect(parts({ glb: good, fog: { ...good, own: 0 } })).toMatchObject(failure('fog: its first load must compile a shader that no part before it did'))
  expect(parts({ glb: good }, { failed: 1 })).toMatchObject(failure('every file must load'))
})

it('wants many lights to draw with the range shader and to compile only the first time on each side of the limit (issue #491)', () => {
  const draw = (variant: string, calls: object = NONE): object => ({ calls, variants: [variant] })
  const alive = { geometries: 2, pipelines: 1 }
  const good = {
    backend: 'webgpu', first: draw('range', WORK), restart: draw('range'), replacement: draw('range'), replacedAgain: draw('range'), change: draw('range'),
    crossings: [draw('native', WORK), draw('range', WORK), draw('native'), draw('range')],
    once: alive, many: alive, unloaded: { geometries: 0, pipelines: 0 },
  }
  const lights = (change: object, backend = 'webgpu'): unknown =>
    evaluate(`restart.assertManyLights(${JSON.stringify({ ...good, ...change })}, ${JSON.stringify(backend)})`)
  expect(lights({})).toEqual({})
  expect(lights({ backend: 'webgl2' }, 'webgl2')).toEqual({})
  expect(lights({ first: draw('native', WORK) })).toMatchObject(failure('first: '))
  expect(lights({ restart: draw('range', WORK) })).toMatchObject(failure('restart: '))
  expect(lights({ crossings: [draw('native'), draw('range'), draw('native', WORK)] })).toMatchObject(failure('crossing 2: '))
  expect(lights({ crossings: [draw('range', WORK)] })).toMatchObject(failure('floor must draw only with the native shader'))
})
