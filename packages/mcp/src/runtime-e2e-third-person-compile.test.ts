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

const block = (name: string, members: string[]): string => [`layout( std140 ) uniform ${name} {`, ...members, '};'].join('\n')
const RENDER = ['mat4 cameraWorldMatrix;', 'float near;', 'float fog;']
const OBJECT = ['mat3 nodeUniform1;', 'vec3 nodeUniform2;']
const BODY = 'void main() {\na = near;\nb = fog;\n}'
const shader = (render = RENDER, object = OBJECT, body = BODY): string =>
  [block('render', render), block('object', object), body].join('\n')
const LIT = shader()
/** The matrix in another place of its block. */
const MOVED = shader(['float near;', 'float fog;', 'mat4 cameraWorldMatrix;'])
const COMPILED = { shown: true, programs: [] as string[], before: [LIT], restarted: [MOVED] }
const GOOD = { backend: 'webgl2', compiled: COMPILED, control: { shown: true, programs: ['scene'], before: [LIT], restarted: [MOVED] } }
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

it('wants a control that saw programs, a wait that ended with the scene and no more on a restart than the control', () => {
  expect(judge({ control: { ...GOOD.control, programs: [] } })).toMatchObject(failure('or the count proves nothing'))
  expect(judge({ compiled: { ...COMPILED, shown: false } })).toMatchObject(failure('must resolve true'))
  expect(judge({ compiled: { ...COMPILED, restarted: [] } })).toEqual({})
  expect(judge({ compiled: { ...COMPILED, restarted: [MOVED, MOVED] } })).toMatchObject(failure('no more programs than after the control'))
  expect(judge({ backend: 'webgpu' })).toMatchObject(failure('the counts are of WebGL2 calls'))
})

it('wants a restart to link nothing but an earlier program with the members of its uniform blocks in another order', () => {
  const restarted = (source: string): unknown => judge({ compiled: { ...COMPILED, restarted: [source] } })
  const refused = (source: string): void => expect(restarted(source)).toMatchObject(failure('in another order'))
  expect(restarted(MOVED)).toEqual({})
  // Several members, in more than one block.
  expect(restarted(shader([...RENDER].reverse(), [...OBJECT].reverse()))).toEqual({})
  // The same one linked again after it was freed, and statements of the body in another order.
  refused(LIT)
  refused(shader(RENDER, OBJECT, 'void main() {\nb = fog;\na = near;\n}'))
  // A member of another type, one that is missing and one in another block.
  refused(shader(['mat4 cameraWorldMatrix;', 'int near;', 'float fog;']))
  refused(shader(['mat4 cameraWorldMatrix;', 'float near;']))
  refused(shader(['mat4 cameraWorldMatrix;', 'float near;'], [...OBJECT, 'float fog;']))
})

it('wants the reflection of a compiled run to exist and to have been drawn during the wait', () => {
  const reflected = (value: object | null): unknown => evaluate(`compile.assertReflected(${JSON.stringify({ reflected: value })})`)
  expect(reflected({ drawn: true })).toEqual({})
  expect(reflected({ drawn: false })).toMatchObject(failure('drawn during the wait'))
  expect(reflected(null)).toMatchObject(failure('drawn during the wait'))
})
