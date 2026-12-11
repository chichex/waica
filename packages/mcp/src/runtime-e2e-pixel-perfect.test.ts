import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Runs one expression over scripts/runtime-e2e-pixel-perfect.mjs's exports in native Node, as the e2e does. */
function evaluate(expression: string, ci = ''): unknown {
  const script = `
    import * as leg from './scripts/runtime-e2e-pixel-perfect.mjs';
    let result;
    try { result = { value: ${expression} }; } catch (error) { result = { error: error.message }; }
    console.log(JSON.stringify(result));
  `
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: ci },
  }))
}

const RECT = { scale: 2, x: 30, y: 20, width: 640, height: 360 }
const VIEW = { position: [3.21, -1], drawn: [3.2, -1], framePixel: 1 / 15 }
const CRISP = { width: 700, height: 400, blocks: 57_600, unevenBlocks: 0, colors: 40, marginColors: 1 }
const SMOOTH = { ...CRISP, unevenBlocks: 900 }

function frames(frame: object, control: object = SMOOTH, on = { renderBackend: 'webgl2', ci: '' }): unknown {
  return evaluate(`leg.assertFrames(${JSON.stringify({ frame, control, rect: RECT, view: VIEW, renderBackend: on.renderBackend })})`, on.ci)
}

it('places the frame where the engine does: the largest whole scale, centred, floored', () => {
  expect(evaluate('leg.wholeScaleRect({ width: 700, height: 400 }, { width: 320, height: 180 })')).toEqual({ value: RECT })
  // The engine's own case (pixel-frame.test.ts): 640×360 on 1366×768 is 1280×720 at (43, 24).
  expect(evaluate('leg.wholeScaleRect({ width: 1366, height: 768 }, { width: 640, height: 360 })'))
    .toEqual({ value: { scale: 2, x: 43, y: 24, width: 1280, height: 720 } })
})

it('reads a coordinate as on the Frame Pixel grid only at a whole number of pixels', () => {
  expect(evaluate('[leg.onFramePixelGrid(3.2, 1 / 15), leg.onFramePixelGrid(-1, 1 / 15), leg.onFramePixelGrid(3.21, 1 / 15)]'))
    .toEqual({ value: [true, true, false] })
})

it('accepts a frame of whole Frame Pixels in a one-color letterbox beside a control that is not', () => {
  expect(frames(CRISP)).toEqual({ value: { rect: RECT, view: VIEW, frame: CRISP, control: SMOOTH } })
})

it.each([
  ['a Frame Pixel split across screen pixels', { ...CRISP, unevenBlocks: 1 }, SMOOTH, 'one 2×2 square'],
  ['a letterbox of two colors', { ...CRISP, marginColors: 2 }, SMOOTH, 'letterbox'],
  ['a control the check cannot tell apart', CRISP, CRISP, 'proves nothing'],
  ['a blank frame off CI', { ...CRISP, colors: 1 }, SMOOTH, 'one flat color'],
] as const)('rejects %s', (...[, frame, control, message]) => {
  expect(frames(frame, control)).toMatchObject({ error: expect.stringContaining(message) as unknown })
})

// expectsBlankLighting's own condition: CI, Linux, WebGPU (issue #151).
it.runIf(process.platform === 'linux')('lets a blank frame and control pass, reported, only on the Linux WebGPU of CI', () => {
  const blank = { ...CRISP, colors: 1 }
  const blankControl = { ...SMOOTH, unevenBlocks: 0, colors: 1 }
  expect(frames(blank, blankControl, { renderBackend: 'webgpu', ci: '1' })).toMatchObject({
    value: { expectedBlank: 'https://github.com/chichex/waica/issues/151', blank: { frame: true, control: true } },
  })
  expect(frames(blank, blankControl, { renderBackend: 'webgl2', ci: '1' })).toMatchObject({ error: expect.stringContaining('proves nothing') as unknown })
  expect(frames({ ...blank, unevenBlocks: 1 }, blankControl, { renderBackend: 'webgpu', ci: '1' })).toMatchObject({ error: expect.stringContaining('one 2×2 square') as unknown })
})
