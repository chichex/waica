// Issue #442: the bloom of a 3D scene, on the board the third-person leg draws
// brighter than white (runtime-e2e-third-person.mjs). Each capture turns it on
// for itself, never in the shipped demo.
import assert from 'node:assert/strict'
import { brightness, maxChannelDifference, POST_TOLERANCE, predictedPost } from './runtime-e2e-lighting.mjs'

/** A color grade and a vignette over the board, both far from neutral. */
export const BOARD_EFFECTS = { colorGrade: { contrast: 0.8 }, vignette: { intensity: 0.8, radius: 0.1 } }

/** What an empty bloom block takes: the engine's BLOOM_DEFAULTS. */
const DEFAULTS = { intensity: 0.5, radius: 0.5, threshold: 1 }
/** Linear light no pixel of the board reaches: its light draws it at about 10. */
const OVER_THE_BOARD = 1000
/** A light that draws the board at about ten million, past the 65504 a half-float holds; it does not reach the wall. */
const BLINDING_LIGHT = { intensity: 1.5e7, distance: 2 }
/** The bloom that adds the most light: where the cap on what a pixel gives its halo (frame-bloom.ts) is tightest. */
const STRONGEST = { intensity: 4, radius: 0 }
/** How much the halo must brighten the wall over the board, summed over RGB: a margin, not a tolerance. */
const MIN_HALO = 30
/** How much more a blue board's halo must raise blue than red or green: a margin, not a tolerance. */
const MIN_BLUE_LEAD = 15

/**
 * Against the board in high dynamic range without bloom (`hdr`): the wall over the board glows and a floor point far
 * from it does not change; a threshold over the board's light spreads nothing; a pure blue above white, whose
 * luminance stays under it, glows blue; a light past what three's targets hold glows at least as much, and leaves no
 * black hole; and under no exposure the halo goes black with the frame, then graded and darkened like it, so it was
 * added before all of them. `capture(name, options)` draws the board.
 */
export async function assertBloom(hdr, capture) {
  const post = { hdr: true, bloom: {} }
  const white = await capture('bloom', { post })
  const blue = await capture('bloom-blue', { post, color: 0x0000ff })
  const over = await capture('bloom-over-threshold', { post: { hdr: true, bloom: { threshold: OVER_THE_BOARD } } })
  const blinding = await capture('bloom-blinding', { post: { hdr: true, bloom: STRONGEST }, light: BLINDING_LIGHT })
  const unexposed = await capture('bloom-unexposed', { post: { ...post, exposure: 0, ...BOARD_EFFECTS } })
  const predicted = predictedPost([0, 0, 0], unexposed.points.overBoard, BOARD_EFFECTS)
  const [red, green, lead] = [0, 1, 2].map((channel) => blue.samples.overBoard[channel] - hdr.samples.overBoard[channel])
  const measured = {
    halo: brightness(white.samples.overBoard) - brightness(hdr.samples.overBoard),
    farDifference: maxChannelDifference(white.samples.shippedControl, hdr.samples.shippedControl),
    overThresholdDifference: maxChannelDifference(over.samples.overBoard, hdr.samples.overBoard),
    blueLead: lead - Math.max(red, green),
    unexposedDifference: maxChannelDifference(unexposed.samples.overBoard, predicted),
    predicted,
    overBoard: { hdr: hdr.samples.overBoard, white: white.samples.overBoard, blue: blue.samples.overBoard, over: over.samples.overBoard, blinding: blinding.samples.overBoard, unexposed: unexposed.samples.overBoard },
  }
  const detail = JSON.stringify(measured)
  assert.ok(measured.halo >= MIN_HALO, `the background next to the board must glow; ${detail}`)
  assert.ok(measured.farDifference <= POST_TOLERANCE, `a floor point far from the board must not change; ${detail}`)
  assert.ok(measured.overThresholdDifference <= POST_TOLERANCE, `a threshold over the board's light must spread no halo; ${detail}`)
  assert.ok(measured.blueLead >= MIN_BLUE_LEAD, `a pure blue above white must glow blue; ${detail}`)
  assert.ok(brightness(blinding.samples.overBoard) >= brightness(white.samples.overBoard), `a light past a half-float's range must glow, not leave a black hole; ${detail}`)
  assert.ok(measured.unexposedDifference <= POST_TOLERANCE, `the bloom must be added before exposure, tone mapping, color grade and vignette; ${detail}`)
  assert.deepEqual(white.snapshot.post, { vignette: null, colorGrade: null, hdr: true, bloom: DEFAULTS, ambientOcclusion: null, exposure: 1, gamma: 1 })
  return measured
}
