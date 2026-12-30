import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Runs one expression over scripts/runtime-e2e-asset-prepare.mjs's exports in native Node, as the e2e does. */
function evaluate(expression: string): unknown {
  const script = `
    import * as leg from './scripts/runtime-e2e-asset-prepare.mjs';
    let result;
    try { result = { value: await ${expression} }; } catch (error) { result = { error: error.message }; }
    console.log(JSON.stringify(result));
  `
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
  }))
}

const RED = [[255, 0, 0, 255], [128, 0, 0, 255]]
const NONE = { uploads: 0, compiles: 0, links: 0, freed: 0 }
const WORK = { uploads: 1, compiles: 2, links: 1, freed: 0 }
const PREPARED = { backend: 'webgl2', readied: WORK, appeared: NONE, colors: RED }
const PRELOADED = { backend: 'webgl2', readied: NONE, appeared: WORK, colors: RED }

function appearance(prepared: object, preloaded: object = PRELOADED): unknown {
  return evaluate(`leg.assertAppearance('plain', ${JSON.stringify({ prepared, preloaded })})`)
}

function failure(message: string): { error: unknown } {
  return { error: expect.stringContaining(message) as unknown }
}

it('accepts a prepared sheet whose first frame costs nothing beside a preloaded one that pays for it', () => {
  expect(appearance(PREPARED)).toEqual({})
})

it.each(['uploads', 'compiles', 'links'] as const)('judges the %s apart from the other counts', (cost) => {
  expect(appearance({ ...PREPARED, appeared: { ...NONE, [cost]: 1 } })).toMatchObject(failure(`must have no ${cost}`))
  expect(appearance({ ...PREPARED, readied: { ...WORK, [cost]: 0 } })).toMatchObject(failure(`prepare() must do the ${cost} itself`))
  // A counter that stopped counting reads 0 everywhere: the control catches it.
  expect(appearance(PREPARED, { ...PRELOADED, appeared: { ...WORK, [cost]: 0 } })).toMatchObject(failure(`must have ${cost}, or the count proves nothing`))
  expect(appearance(PREPARED, { ...PRELOADED, readied: { ...NONE, [cost]: 1 } })).toMatchObject(failure(`preload() must leave the ${cost}`))
})

it('rejects a counted frame that did not show the sheet, or drew on another Render Backend', () => {
  const background = [26, 26, 46, 255]
  expect(appearance({ ...PREPARED, colors: [RED[0], background] })).toMatchObject(failure('both sprites must show the sheet'))
  expect(appearance({ ...PREPARED, backend: 'webgpu' })).toMatchObject(failure('the counts are of WebGL2 calls'))
})

it('judges a sheet prepared in play by every frame drawn meanwhile and by its own first one', () => {
  const green = [0, 255, 0, 255]
  const blank = [0, 0, 0, 0]
  const good = { backend: 'webgl2', held: 3, during: [green, green, green, green], readied: { ...WORK, compiles: 0, links: 0 }, appeared: NONE, colors: [green, RED[0]] }
  const inPlay = (change: object): unknown => evaluate(`leg.assertInPlay(${JSON.stringify({ ...good, ...change })})`)
  // The sheet on screen compiled the shader already, so prepare() may have nothing left to compile.
  expect(inPlay({})).toEqual({})
  expect(inPlay({ held: 0 })).toMatchObject(failure('frames must be drawn before prepare() ends, or the case proves nothing'))
  expect(inPlay({ during: [green, blank, green] })).toMatchObject(failure('every frame drawn before prepare() ends must show the sheet on screen'))
  expect(inPlay({ readied: NONE })).toMatchObject(failure('prepare() must do the uploads itself'))
  expect(inPlay({ appeared: { ...NONE, uploads: 1 } })).toMatchObject(failure('must have no uploads'))
  expect(inPlay({ appeared: { ...NONE, compiles: 1 } })).toMatchObject(failure('must have no compiles'))
  expect(inPlay({ colors: [green, green] })).toMatchObject(failure('both sheets must show'))
})

it('tells a freed sheet from a kept one', () => {
  const kept = { freed: 0, warnings: ['[waica] assets: "blob:x" is still in use, so release() kept it'] }
  const good = { unused: { freed: 1, warnings: [] }, shown: kept, colors: RED }
  const release = (result: object): unknown => evaluate(`leg.assertRelease(${JSON.stringify(result)})`)
  expect(release(good)).toEqual({})
  expect(release({ ...good, unused: { freed: 0, warnings: [] } })).toMatchObject(failure('must free its one texture'))
  expect(release({ ...good, shown: { ...kept, freed: 1 } })).toMatchObject(failure('must free nothing'))
  expect(release({ ...good, shown: { ...kept, warnings: [] } })).toMatchObject(failure('must warn once'))
  expect(release({ ...good, colors: [RED[0], [26, 26, 46, 255]] })).toMatchObject(failure('must still show'))
})

it('runs on the WebGL2 leg alone and says so on the other', () => {
  expect(evaluate(`leg.runAssetPrepareLeg({ renderLeg: { backend: 'webgpu' } })`))
    .toEqual({ value: { assetPrepare: 'skipped on webgpu: it counts WebGL2 calls' } })
})
