import { describe, expect, it } from 'vitest'
import { AUDIO_SPATIAL_DEFAULTS, attenuationForDistance, distancesProblem, panForOffset } from './spatial.js'

describe('attenuationForDistance (CA-8)', () => {
  it('is full volume at or inside the reference distance', () => {
    expect(attenuationForDistance(0)).toBe(1)
    expect(attenuationForDistance(AUDIO_SPATIAL_DEFAULTS.referenceDistance)).toBe(1)
    expect(attenuationForDistance(AUDIO_SPATIAL_DEFAULTS.referenceDistance - 0.5)).toBe(1)
  })

  it('is silent at or beyond the max distance', () => {
    expect(attenuationForDistance(AUDIO_SPATIAL_DEFAULTS.maxDistance)).toBe(0)
    expect(attenuationForDistance(AUDIO_SPATIAL_DEFAULTS.maxDistance + 100)).toBe(0)
  })

  it('decreases monotonically between the two boundaries', () => {
    const { referenceDistance, maxDistance } = AUDIO_SPATIAL_DEFAULTS
    const span = maxDistance - referenceDistance
    const a = attenuationForDistance(referenceDistance + span * 0.25)
    const b = attenuationForDistance(referenceDistance + span * 0.5)
    const c = attenuationForDistance(referenceDistance + span * 0.75)
    expect(a).toBeGreaterThan(b)
    expect(b).toBeGreaterThan(c)
    expect(a).toBeLessThan(1)
    expect(c).toBeGreaterThan(0)
  })
})

describe('attenuationForDistance with chosen distances', () => {
  it('defaults to 3 and 16', () => {
    expect(attenuationForDistance(3)).toBe(1)
    expect(attenuationForDistance(9.5)).toBeCloseTo(0.5, 10)
    expect(attenuationForDistance(16)).toBe(0)
  })

  it('is a straight line between the two distances', () => {
    const distances = { referenceDistance: 20, maxDistance: 60 }
    expect(attenuationForDistance(20, distances)).toBe(1)
    expect(attenuationForDistance(30, distances)).toBeCloseTo(0.75, 10)
    expect(attenuationForDistance(50, distances)).toBeCloseTo(0.25, 10)
    expect(attenuationForDistance(60, distances)).toBe(0)
  })

  it('cuts off sharply when the two are equal, without NaN', () => {
    const distances = { referenceDistance: 5, maxDistance: 5 }
    expect(attenuationForDistance(4.9, distances)).toBe(1)
    expect(attenuationForDistance(5, distances)).toBe(1)
    expect(attenuationForDistance(5.1, distances)).toBe(0)
    expect(attenuationForDistance(0, { referenceDistance: 0, maxDistance: 0 })).toBe(1)
  })
})

describe('distancesProblem', () => {
  it.each([
    [-1, 16],
    [3, -1],
    [Number.NaN, 16],
    [3, Number.NaN],
    [3, Number.POSITIVE_INFINITY],
    [Number.NEGATIVE_INFINITY, 16],
    [16, 3],
  ])('refuses %s and %s', (referenceDistance, maxDistance) => {
    expect(distancesProblem({ referenceDistance, maxDistance })).not.toBeNull()
  })

  it.each([
    [3, 16],
    [5, 5],
    [0, 0],
    [0, 10],
  ])('accepts %s and %s', (referenceDistance, maxDistance) => {
    expect(distancesProblem({ referenceDistance, maxDistance })).toBeNull()
  })
})

describe('panForOffset (CA-8)', () => {
  it('is centered at zero offset', () => {
    expect(panForOffset(0)).toBe(0)
  })

  it('pans right (positive) for a positive offset, left (negative) for a negative one', () => {
    expect(panForOffset(1)).toBeGreaterThan(0)
    expect(panForOffset(-1)).toBeLessThan(0)
  })

  it('clamps to [-1, 1] beyond the pan distance', () => {
    expect(panForOffset(AUDIO_SPATIAL_DEFAULTS.panDistance * 10)).toBe(1)
    expect(panForOffset(-AUDIO_SPATIAL_DEFAULTS.panDistance * 10)).toBe(-1)
  })

  it('is antisymmetric', () => {
    expect(panForOffset(2)).toBeCloseTo(-panForOffset(-2), 10)
  })
})
