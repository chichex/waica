import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Runs one expression over the exports of the leg's compiled-scene script, in native Node, as the e2e does: its value or the error it throws. */
function evaluate(expression: string): unknown {
  const script = `
    import * as compile from './scripts/runtime-e2e-third-person-compile.mjs';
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

const COMPILED = { shown: true, programs: [] as string[], restarted: 0 }
const GOOD = { backend: 'webgl2', compiled: COMPILED, control: { programs: ['scene'] } }
const judge = (change: object, written?: object[]): unknown =>
  evaluate(`compile.assertCompiled(${JSON.stringify({ ...GOOD, ...change })}, ${JSON.stringify(written)})`)

it('wants the first frames of a compiled scene to create no program but those written down', () => {
  const written = [{ part: 'shadow-late', why: 'for the test' }]
  expect(judge({})).toEqual({})
  expect(judge({ compiled: { ...COMPILED, programs: ['a shadow-late shader'] } }, written)).toEqual({})
  expect(judge({ compiled: { ...COMPILED, programs: ['a shadow-late shader', 'another'] } }, written))
    .toMatchObject(failure('no program but those written down'))
  expect(judge({ compiled: { ...COMPILED, programs: ['another'] } })).toMatchObject(failure('no program but those written down'))
})

it('wants a control that saw programs, a wait that ended with the scene and a restart with none', () => {
  expect(judge({ control: { programs: [] } })).toMatchObject(failure('or the count proves nothing'))
  expect(judge({ compiled: { ...COMPILED, shown: false } })).toMatchObject(failure('must resolve true'))
  expect(judge({ compiled: { ...COMPILED, restarted: 1 } })).toMatchObject(failure('a restart with loadSceneByName after it'))
  expect(judge({ backend: 'webgpu' })).toMatchObject(failure('the counts are of WebGL2 calls'))
})
