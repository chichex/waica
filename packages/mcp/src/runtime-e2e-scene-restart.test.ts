import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Runs one assertion of the leg's scene-restart script on `args`, in native Node, as the e2e does: the error it throws, if any. */
function judge(assertion: string, ...args: readonly unknown[]): unknown {
  const script = `
    import * as restart from './scripts/runtime-e2e-scene-restart.mjs';
    let result = {};
    try { restart.${assertion}(...${JSON.stringify(args)}) } catch (error) { result = { error: error.message }; }
    console.log(JSON.stringify(result));
  `
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
  }))
}

function failure(message: string): { error: unknown } {
  return { error: expect.stringContaining(message) as unknown }
}

const RED = [255, 0, 0, 255]
const GREEN = [0, 255, 0, 255]
const BACKGROUND = [26, 26, 46, 255]
const NONE = { uploads: 0, compiles: 0, links: 0, freed: 0 }
const WORK = { uploads: 4, compiles: 6, links: 3, freed: 0 }

it('wants a restart with no upload, no compile and no link', () => {
  const level = [RED, GREEN, RED, GREEN]
  const good = { backend: 'webgl2', restarted: NONE, particles: { first: 0, settled: 3 }, before: level, after: [RED, GREEN, RED, [4, 250, 4, 255]] }
  const restart = (change: object): unknown => judge('assertRestart', 'plain', { ...good, ...change })
  expect(restart({})).toEqual({})
  for (const cost of ['uploads', 'compiles', 'links']) {
    expect(restart({ restarted: { ...NONE, [cost]: 1 } })).toMatchObject(failure(`a restart must have no ${cost}`))
  }
  expect(restart({ particles: { first: 1, settled: 3 } })).toMatchObject(failure('the first frame must have no particle'))
  expect(restart({ particles: { first: 0, settled: 0 } })).toMatchObject(failure('the emitter must have emitted'))
  expect(restart({ before: [RED, GREEN, RED, BACKGROUND] })).toMatchObject(failure('every image must show before the restart'))
  expect(restart({ after: [RED, GREEN, BACKGROUND, GREEN] })).toMatchObject(failure('must look the same after the restart'))
  expect(restart({ backend: 'webgpu' })).toMatchObject(failure('the counts are of WebGL2 calls'))
})

it('wants an unloadScene() of its own to free every image, and each counter to see the next load', () => {
  const good = { backend: 'webgl2', freed: 4, reloaded: WORK }
  const reload = (change: object): unknown => judge('assertReload', { ...good, ...change })
  expect(reload({})).toEqual({})
  expect(reload({ freed: 3 })).toMatchObject(failure('must free every image at once'))
  // A counter that stopped counting reads 0 everywhere: the control catches it.
  for (const cost of ['uploads', 'compiles', 'links']) {
    expect(reload({ reloaded: { ...WORK, [cost]: 0 } })).toMatchObject(failure(`must have ${cost}, or the count proves nothing`))
  }
})

it('wants the second sheet of an AnimatedSprite, and a map of Tall Tiles, to restart at no cost', () => {
  const sheet = { backend: 'webgl2', restarted: NONE, before: GREEN, settled: RED, after: GREEN }
  expect(judge('assertSecondSheet', sheet)).toEqual({})
  expect(judge('assertSecondSheet', { ...sheet, restarted: { ...NONE, uploads: 1 } })).toMatchObject(failure('must have no uploads'))
  // Shown all along, it would not prove that a sheet out of sight is kept.
  expect(judge('assertSecondSheet', { ...sheet, settled: GREEN })).toMatchObject(failure('not right after it'))
  const tall = { backend: 'webgl2', restarted: NONE, after: RED }
  expect(judge('assertTallTiles', tall)).toEqual({})
  expect(judge('assertTallTiles', { ...tall, restarted: { ...NONE, links: 1 } })).toMatchObject(failure('must have no links'))
  expect(judge('assertTallTiles', { ...tall, after: BACKGROUND })).toMatchObject(failure('the tile must show'))
})

it('wants another scene to upload its new image alone, compile nothing and free the image it does not show', () => {
  const change = (counts: object, colors = [RED, GREEN]): unknown =>
    judge('assertChange', { backend: 'webgl2', changed: { ...NONE, uploads: 1, freed: 1, ...counts }, colors })
  expect(change({})).toEqual({})
  expect(change({ uploads: 2 })).toMatchObject(failure('only the image that is new must be uploaded'))
  expect(change({ uploads: 0 })).toMatchObject(failure('only the image that is new must be uploaded'))
  expect(change({ compiles: 2 })).toMatchObject(failure('the shader both scenes use must have no compiles'))
  expect(change({ links: 1 })).toMatchObject(failure('the shader both scenes use must have no links'))
  expect(change({ freed: 0 })).toMatchObject(failure('the image it does not show must be freed'))
  expect(change({}, [RED, RED])).toMatchObject(failure('both of its images must show'))
})

it('wants nothing left alive by many restarts, nor by them in the scene that comes after', () => {
  const level = { textures: 4, programs: 3 }
  const pair = { textures: 2, programs: 1 }
  const good = { backend: 'webgl2', once: level, many: level, other: pair }
  const left = (change: object, alone: object = pair): unknown => judge('assertNothingLeft', { ...good, ...change }, { alone })
  expect(left({})).toEqual({})
  expect(left({ many: { textures: 5, programs: 3 } })).toMatchObject(failure('many restarts must leave alive what one does'))
  expect(left({ other: { textures: 2, programs: 2 } })).toMatchObject(failure('must leave alive what it needs on its own'))
  // Two scenes that need the same would pass with nothing ever freed.
  expect(left({ other: level }, level)).toMatchObject(failure('must need fewer textures'))
})
