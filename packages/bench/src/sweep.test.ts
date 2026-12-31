import { describe, expect, it } from 'vitest'
import { PLAN_BY_KIND } from './page/scenarios.ts'
import { SCENARIOS } from './results.ts'
import { CAPTURE_SCENARIOS, SWEEP, cellSize } from './sweep.ts'

/** Issue #204 CA-17: the spot pair, with the same 50 and 200 casters as the Sun and Point pairs. */
const SPOT_PAIR = {
  'shadows-spot-off-50': { kind: 'shadows-spot-off', n: 50 }, 'shadows-spot-off-200': { kind: 'shadows-spot-off', n: 200 },
  'shadows-spot-on-50': { kind: 'shadows-spot-on', n: 50 }, 'shadows-spot-on-200': { kind: 'shadows-spot-on', n: 200 },
}

/** Issue #397: the same movers among few still Solids and among many. */
const SOLID_MOVERS = {
  'solid-movers-10': { kind: 'solid-movers', n: 10 },
  'solid-movers-500': { kind: 'solid-movers', n: 500 },
}

/** Issues #435 and #475: the reference scenes of #432, each with one animated character. */
const REFERENCE_SCENES = {
  'indoor-room-1': { kind: 'indoor-room', n: 1 },
  'night-forest-1': { kind: 'night-forest', n: 1 },
}

const ROOM_WORKLOADS = { ...REFERENCE_SCENES, 'navigation-movers-20': { kind: 'navigation-movers', n: 20 } }

describe('SWEEP', () => {
  it('lists every scenario id with its kind and size', () => {
    expect(SWEEP).toEqual({
      'static-sprites-1000': { kind: 'static-sprites', n: 1000 },
      'static-sprites-5000': { kind: 'static-sprites', n: 5000 },
      'static-sprites-20000': { kind: 'static-sprites', n: 20000 },
      'spawn-churn-10': { kind: 'spawn-churn', n: 10 },
      'spawn-churn-50': { kind: 'spawn-churn', n: 50 },
      'spawn-churn-200': { kind: 'spawn-churn', n: 200 },
      'animated-sprites-500': { kind: 'animated-sprites', n: 500 },
      'animated-sprites-2000': { kind: 'animated-sprites', n: 2000 },
      'bullet-hell-10': { kind: 'bullet-hell', n: 10 },
      'bullet-hell-20': { kind: 'bullet-hell', n: 20 },
      'bullet-hell-40': { kind: 'bullet-hell', n: 40 },
      'lights-occlusion-8': { kind: 'lights-occlusion', n: 8 },
      'lights-occlusion-32': { kind: 'lights-occlusion', n: 32 },
      'falling-boxes-200': { kind: 'falling-boxes', n: 200 },
      'falling-boxes-1000': { kind: 'falling-boxes', n: 1000 },
      'skinned-characters-50': { kind: 'skinned-characters', n: 50 },
      'skinned-characters-200': { kind: 'skinned-characters', n: 200 },
      'shadows-sun-off-50': { kind: 'shadows-sun-off', n: 50 }, 'shadows-sun-off-200': { kind: 'shadows-sun-off', n: 200 },
      'shadows-sun-on-50': { kind: 'shadows-sun-on', n: 50 }, 'shadows-sun-on-200': { kind: 'shadows-sun-on', n: 200 },
      'shadows-point-off-50': { kind: 'shadows-point-off', n: 50 }, 'shadows-point-off-200': { kind: 'shadows-point-off', n: 200 },
      'shadows-point-on-50': { kind: 'shadows-point-on', n: 50 }, 'shadows-point-on-200': { kind: 'shadows-point-on', n: 200 },
      'shadows-four-point-off-50': { kind: 'shadows-four-point-off', n: 50 }, 'shadows-four-point-off-200': { kind: 'shadows-four-point-off', n: 200 },
      'shadows-four-point-on-50': { kind: 'shadows-four-point-on', n: 50 }, 'shadows-four-point-on-200': { kind: 'shadows-four-point-on', n: 200 },
      ...SPOT_PAIR,
      'blended-characters-50': { kind: 'blended-characters', n: 50 },
      'blended-characters-200': { kind: 'blended-characters', n: 200 }, ...SOLID_MOVERS, ...ROOM_WORKLOADS,
    })
  })

  it('runs the scenarios in sweep order, and every one has a plan', () => {
    expect(SCENARIOS).toEqual(Object.keys(SWEEP))
    expect(SCENARIOS).toHaveLength(40)
    expect(new Set(SCENARIOS).size).toBe(40)
    // Issue #204 CA-17: the spot pair follows the twelve Sun/Point shadow scenarios.
    expect(SCENARIOS.slice(29, 33)).toEqual(['shadows-spot-off-50', 'shadows-spot-off-200', 'shadows-spot-on-50', 'shadows-spot-on-200'])
    // Issue #205 CA-25: the blended pair comes after the seventeen historical, the twelve shadow and the four spot scenarios.
    expect(SCENARIOS.slice(33, 35)).toEqual(['blended-characters-50', 'blended-characters-200'])
    for (const name of SCENARIOS) expect(PLAN_BY_KIND[SWEEP[name].kind]).toBeTypeOf('function')
  })
})

describe('the Solid movers (issue #397)', () => {
  it('come after the blended pair', () => {
    expect(SCENARIOS.slice(35, 37)).toEqual(Object.keys(SOLID_MOVERS))
  })
})

describe('the reference scenes (issues #435 and #475)', () => {
  it('keep their sweep positions, the indoor room and then the night forest', () => {
    expect(SCENARIOS.slice(37, 39)).toEqual(Object.keys(REFERENCE_SCENES))
  })

  it('are what --capture photographs', () => {
    expect(CAPTURE_SCENARIOS).toEqual(['indoor-room-1', 'night-forest-1'])
  })
})

describe('cellSize', () => {
  it('sizes a sprite to 80% of its grid cell, so neighbours never overlap', () => {
    for (const count of [300, 1000, 5000, 20000]) {
      const size = cellSize(count)
      const cols = Math.ceil(Math.sqrt((count * 16) / 9))
      const rows = Math.ceil(count / cols)
      expect(size).toBeLessThan(Math.min(16 / cols, 9 / rows))
      expect(size).toBeCloseTo(0.8 * Math.min(16 / cols, 9 / rows), 6)
    }
  })
})
