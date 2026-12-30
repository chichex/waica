import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Runs one expression over the exports of the leg's two scripts, `leg` and `sharing`, in native Node, as the e2e does. */
function evaluate(expression: string): unknown {
  const script = `
    import * as leg from './scripts/runtime-e2e-asset-prepare.mjs';
    import * as sharing from './scripts/runtime-e2e-asset-sharing.mjs';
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

const BACKGROUND = [26, 26, 46, 255]

it('wants one upload for all that shows an image, and none beside a Sprite that shows it (issue #428)', () => {
  const seen = (uploads: number, colors = RED): object => ({ uploads, colors })
  const alone = { backend: 'webgl2', appeared: seen(1), again: seen(1) }
  const beside = { backend: 'webgl2', appeared: seen(0), again: seen(0) }
  const sharing = (change: object, again = 1): unknown =>
    evaluate(`sharing.assertSharing(${JSON.stringify({ show: 'emitters', batch: true, again })}, ${JSON.stringify({ alone, beside, ...change })})`)
  expect(sharing({})).toEqual({})
  expect(sharing({ alone: { ...alone, again: seen(0) } }, 0)).toEqual({})

  expect(sharing({ alone: { ...alone, appeared: seen(3) } })).toMatchObject(failure('must be uploaded exactly once'))
  // Nothing reached the counted frame: not a shared texture.
  expect(sharing({ alone: { ...alone, appeared: seen(0) } })).toMatchObject(failure('must be uploaded exactly once'))
  expect(sharing({ alone: { ...alone, again: seen(3) } })).toMatchObject(failure('must take 1 uploads'))
  expect(sharing({ beside: { ...beside, appeared: seen(1) } })).toMatchObject(failure('a Sprite already shows must not be uploaded'))
  expect(sharing({ beside: { ...beside, again: seen(1) } })).toMatchObject(failure('the Sprite must keep the texture'))
  expect(sharing({ beside: { ...beside, again: seen(0, [BACKGROUND]) } })).toMatchObject(failure('the image must show in the counted frame'))
  expect(sharing({ alone: { ...alone, backend: 'webgpu' } })).toMatchObject(failure('the counts are of WebGL2 calls'))
})

it('wants a prepared image on one emitter after another with no upload (issue #428)', () => {
  const good = { backend: 'webgl2', uploads: 0, hits: RED }
  const emitters = (change: object): unknown => evaluate(`sharing.assertPreparedEmitters(${JSON.stringify({ ...good, ...change })})`)
  expect(emitters({})).toEqual({})
  expect(emitters({ uploads: 1 })).toMatchObject(failure('no hit may upload the image'))
  expect(emitters({ hits: [RED[0], BACKGROUND] })).toMatchObject(failure('must show on both hits'))
  expect(emitters({ hits: [RED[0]] })).toMatchObject(failure('must show on both hits'))
  expect(emitters({ backend: 'webgpu' })).toMatchObject(failure('the counts are of WebGL2 calls'))
})

it('wants each sprite on its own frame of a sheet uploaded once (issue #428)', () => {
  const green = [0, 255, 0, 255]
  const good = { backend: 'webgl2', uploads: 1, colors: [RED[0], green] }
  const apart = (change: object): unknown => evaluate(`sharing.assertFramesApart(${JSON.stringify({ ...good, ...change })})`)
  expect(apart({})).toEqual({})
  expect(apart({ uploads: 2 })).toMatchObject(failure('must be uploaded exactly once'))
  expect(apart({ colors: [green, green] })).toMatchObject(failure('each sprite must show its own frame'))
  expect(apart({ colors: RED })).toMatchObject(failure('each sprite must show its own frame'))
  expect(apart({ backend: 'webgpu' })).toMatchObject(failure('the counts are of WebGL2 calls'))
})

it('runs on the WebGL2 leg alone and says so on the other', () => {
  expect(evaluate(`leg.runAssetPrepareLeg({ renderLeg: { backend: 'webgpu' } })`))
    .toEqual({ value: { assetPrepare: 'skipped on webgpu: it counts WebGL2 calls' } })
})
