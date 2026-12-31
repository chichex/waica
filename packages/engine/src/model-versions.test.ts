import { describe, expect, it } from 'vitest'
import { readDrawDistance, readLighterVersions, readyVersion, versionAt, type VersionLimits, type VersionPlace } from './model-versions.js'

/** Two lighter versions, at 30 and at 60, and nothing from 100 on. */
const LIMITS: VersionLimits = { starts: [30, 60], end: 100 }

/** The versions drawn as the camera goes through these distances, one after another. */
function along(distances: readonly number[], limits = LIMITS): VersionPlace[] {
  let current: VersionPlace = 0
  return distances.map((distance) => (current = versionAt(distance, limits, current)))
}

describe('the version of a distance (issue #487)', () => {
  it.each([
    [0, 0], [29.99, 0], [30, 1], [30.01, 1], [59.99, 1], [60, 2], [99.99, 2], [100, null], [1e6, null],
  ])('at %d it is %s, seen for the first time', (distance, version) => {
    expect(versionAt(distance, LIMITS)).toBe(version)
  })

  it('goes back only once the camera is 5% nearer than the limit', () => {
    expect(along([30, 29.9, 28.51, 28.49, 29.9, 30])).toEqual([1, 1, 1, 0, 0, 1])
    expect(along([60, 57.01, 56.99, 59.9])).toEqual([2, 2, 1, 1])
    expect(along([100, 95.01, 94.99, 99.9])).toEqual([null, null, 2, 2])
  })

  it('does not change while the camera shakes around a limit', () => {
    const shaking = Array.from({ length: 40 }, (_, frame) => 30 + (frame % 2 === 0 ? 1 : -1))
    expect(new Set(along(shaking))).toEqual(new Set([1]))
  })

  it('goes over several versions at once, both ways', () => {
    expect(along([5, 70, 5, 500, 40, 500, 5])).toEqual([0, 2, 0, null, 1, null, 0])
  })

  it('is any distance’s own with no limit, and only the end’s with no lighter version', () => {
    expect(along([0, 1e9], { starts: [], end: Infinity })).toEqual([0, 0])
    expect(along([19, 20, 19.5, 18], { starts: [], end: 20 })).toEqual([0, null, null, 0])
  })

  it('skips a version that begins with another, and never draws one that begins past the end', () => {
    expect(along([9, 10], { starts: [10, 10], end: Infinity })).toEqual([0, 2])
    expect(along([9, 10, 11, 25], { starts: [10, 30], end: 20 })).toEqual([0, 1, 1, null])
  })
})

describe('the version drawn while files are missing (issue #487)', () => {
  it('is the nearest one before it that is there, the Model’s own at last, and none without that one', () => {
    const only = (...there: number[]) => (version: number): boolean => there.includes(version)
    expect(readyVersion(3, only(0, 1, 2, 3))).toBe(3)
    expect(readyVersion(3, only(0, 1))).toBe(1)
    expect(readyVersion(2, only(0, 3))).toBe(0)
    expect(readyVersion(2, only())).toBeNull()
    expect(readyVersion(null, only(0, 1, 2, 3))).toBeNull()
  })
})

describe('reading Model.lighter (issue #487)', () => {
  it('puts the versions in the order of their distance, and leaves out the ones with no file', () => {
    expect(readLighterVersions([{ src: 'far.glb', from: 60 }, { src: '', from: 10 }, { src: 'mid.glb', from: 12.5 }])).toEqual({
      versions: [{ src: 'mid.glb', from: 12.5 }, { src: 'far.glb', from: 60 }],
      problem: null,
    })
    expect(readLighterVersions([])).toEqual({ versions: [], problem: null })
  })

  it('gives a distance that is left out the one of a new version in the inspector', () => {
    expect(readLighterVersions([{ src: 'far.glb' }])).toEqual({ versions: [{ src: 'far.glb', from: 30 }], problem: null })
  })

  it.each([
    [null, 'it must be a list of versions; got null'],
    ['far.glb', 'it must be a list of versions; got "far.glb"'],
    [{ src: 'far.glb', from: 30 }, 'it must be a list of versions; got object'],
    [['far.glb'], 'version 1 of 1 is "far.glb" and not a { src, from }'],
    [[{ src: 'a.glb', from: 1 }, null], 'version 2 of 2 is null and not a { src, from }'],
    [[['far.glb', 30]], 'version 1 of 1 is a list and not a { src, from }'],
    [[{ source: 'far.glb', from: 30 }], 'version 1 of 1 has a field "source", which is neither src nor from'],
    [[{ src: 'far.glb', distance: 60 }], 'version 1 of 1 has a field "distance", which is neither src nor from'],
    [[{ from: 30 }], 'version 1 of 1 has no src that names a file'],
    [[{ src: 7, from: 1 }], 'version 1 of 1 has no src that names a file'],
    [[{ src: 'a.glb', from: -1 }], 'version 1 of 1 has -1 where a distance of 0 or more goes'],
    [[{ src: 'a.glb', from: '30' }], 'version 1 of 1 has "30" where a distance of 0 or more goes'],
    [[{ src: 'a.glb', from: Number.NaN }], 'version 1 of 1 has NaN where a distance of 0 or more goes'],
  ])('leaves no version for %j', (value, problem) => {
    expect(readLighterVersions(value)).toEqual({ versions: [], problem })
  })
})

describe('reading Model.drawDistance (issue #487)', () => {
  it('is a number of units, and 0 for none', () => {
    expect(readDrawDistance(40)).toEqual({ distance: 40, problem: null })
    expect(readDrawDistance(0)).toEqual({ distance: Infinity, problem: null })
  })

  it.each([[-1, '-1'], [Number.NaN, 'NaN'], [Infinity, 'Infinity'], [null, 'null'], ['40', '"40"']])('sets no limit for %j, so the mistake hides nothing', (value, shown) => {
    expect(readDrawDistance(value)).toEqual({ distance: Infinity, problem: `it must be a distance of 0 or more; got ${shown}` })
  })
})
