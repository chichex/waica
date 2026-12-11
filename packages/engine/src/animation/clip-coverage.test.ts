import { describe, expect, it } from 'vitest'
import { clipCoverage, directionGaps, drawnFacingFor, drawnFacings, isPlayableClip } from './clip-coverage'
import { resolveDirectionalClip, type DirectionalAnimation } from './directional'

/** Four facings drawn as three, with west mirrored from east: the top-down shape. */
const FOUR_WAY: DirectionalAnimation = {
  directions: ['n', 's', 'e', 'w'],
  fallbacks: { w: { dir: 'e', flip: true } },
  contract: { required: ['idle'], fallbacks: { walk: 'idle' } },
}

/** Eight facings drawn as five, three of them mirrored: the isometric shape. */
const EIGHT_WAY: DirectionalAnimation = {
  directions: ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'],
  fallbacks: { w: { dir: 'e', flip: true }, nw: { dir: 'ne', flip: true }, sw: { dir: 'se', flip: true } },
  contract: { required: ['idle'], fallbacks: { walk: 'idle', attack: 'idle' } },
}

const SHEET = ['idle-n', 'idle-s', 'idle-e', 'walk-n', 'walk-s', 'walk-e']

describe('clipCoverage', () => {
  it('names each facing drawn or borrowed, with the clip that plays and its mirror', () => {
    expect(clipCoverage(FOUR_WAY, SHEET, 'walk')).toEqual([
      { facing: 'n', kind: 'drawn', clip: 'walk-n', flip: false },
      { facing: 's', kind: 'drawn', clip: 'walk-s', flip: false },
      { facing: 'e', kind: 'drawn', clip: 'walk-e', flip: false },
      { facing: 'w', kind: 'borrowed', clip: 'walk-e', flip: true },
    ])
  })

  it('names a state fallback a stand-in, a facing-less clip plain and a dead end missing', () => {
    const coverage = clipCoverage(FOUR_WAY, ['idle', 'walk-s', 'idle-n'], 'walk')
    expect(coverage.map(({ facing, kind, clip }) => [facing, kind, clip])).toEqual([
      ['n', 'stand-in', 'idle-n'],
      ['s', 'drawn', 'walk-s'],
      ['e', 'stand-in', 'idle'],
      ['w', 'stand-in', 'idle'],
    ])
    expect(clipCoverage(FOUR_WAY, ['walk', 'walk-s'], 'walk').map((entry) => entry.kind)).toEqual(['plain', 'drawn', 'plain', 'plain'])
    expect(clipCoverage(FOUR_WAY, SHEET, 'sprint').map((entry) => entry.kind)).toEqual(['missing', 'missing', 'missing', 'missing'])
  })

  it('plays at every facing exactly what resolveDirectionalClip resolves', () => {
    const sheet = ['idle-n', 'idle-e', 'walk-s', 'walk-ne', 'attack', 'walk-w']
    for (const clip of ['idle', 'walk', 'attack', 'sprint']) {
      const resolved = EIGHT_WAY.directions.map((facing) => resolveDirectionalClip(EIGHT_WAY, sheet, clip, facing))
      expect(clipCoverage(EIGHT_WAY, sheet, clip).map(({ clip: played, flip }) => ({ clip: played, flip })), clip).toEqual(resolved)
    }
  })
})

describe('isPlayableClip', () => {
  it('keeps the literal check when no contract is declared', () => {
    expect(isPlayableClip(['idle', 'walk'], 'idle', undefined)).toBe(true)
    expect(isPlayableClip(['idle', 'walk'], 'run', undefined)).toBe(false)
    // Nothing resolves `idle` to `idle-s` without an archetype contract.
    expect(isPlayableClip(['idle-n', 'idle-s', 'idle-e'], 'idle', undefined)).toBe(false)
  })

  it('accepts a clip that resolves at every declared facing, mirrors and state fallbacks included', () => {
    expect(isPlayableClip(['idle-n', 'idle-s', 'idle-e'], 'idle', FOUR_WAY)).toBe(true)
    // walk -> idle: the character plays an idle instead of a walk.
    expect(isPlayableClip(['idle-n', 'idle-s', 'idle-e'], 'walk', FOUR_WAY)).toBe(true)
    // Facing-less characters ship flat clips; the contract must not break them.
    expect(isPlayableClip(['idle', 'walk'], 'walk', FOUR_WAY)).toBe(true)
  })

  it('rejects a clip that dead-ends at one declared facing', () => {
    // No idle-e, so east dead-ends and west (mirrored from east) with it.
    expect(isPlayableClip(['idle-n', 'idle-s'], 'idle', FOUR_WAY)).toBe(false)
    expect(isPlayableClip(['idle-n', 'idle-s', 'idle-e'], 'sprint', FOUR_WAY)).toBe(false)
  })

  it('rejects everything under a contract that declares no facing, and an empty name', () => {
    expect(isPlayableClip(['idle-n'], 'idle', { ...FOUR_WAY, directions: [] })).toBe(false)
    expect(isPlayableClip(['idle-n', 'idle-s', 'idle-e'], '', FOUR_WAY)).toBe(false)
  })
})

describe('drawnFacings and drawnFacingFor', () => {
  it('lists the facings no directional fallback covers, in declared order', () => {
    expect(drawnFacings(FOUR_WAY)).toEqual(['n', 's', 'e'])
    expect(drawnFacings(EIGHT_WAY)).toEqual(['n', 'ne', 'e', 'se', 's'])
  })

  it('follows a facing to the end of its fallback chain, and keeps it on a cycle', () => {
    expect(drawnFacingFor(EIGHT_WAY, 'nw')).toBe('ne')
    expect(drawnFacingFor(EIGHT_WAY, 'n')).toBe('n')
    const cycle: DirectionalAnimation = { ...FOUR_WAY, fallbacks: { e: { dir: 'w' }, w: { dir: 'e' } } }
    expect(drawnFacingFor(cycle, 'e')).toBe('e')
  })
})

describe('directionGaps', () => {
  it('finds none for a fully drawn clip, a facing-less one or one drawn for no facing', () => {
    expect(directionGaps(FOUR_WAY, SHEET, 'walk')).toEqual([])
    expect(directionGaps(FOUR_WAY, ['walk', 'walk-s'], 'walk')).toEqual([])
    // attack is drawn for no facing: it plays idle on purpose.
    expect(directionGaps(FOUR_WAY, SHEET, 'attack')).toEqual([])
  })

  it('names the art to draw for each facing that plays a stand-in or nothing', () => {
    const sheet = ['idle-n', 'idle-s', 'idle-e', 'walk-s', 'walk-e', 'sprint-s']
    expect(directionGaps(FOUR_WAY, sheet, 'walk')).toEqual([
      { clip: 'walk-n', coverage: [{ facing: 'n', kind: 'stand-in', clip: 'idle-n', flip: false }] },
    ])
    expect(directionGaps(FOUR_WAY, sheet, 'sprint').map(({ clip, coverage }) => [clip, coverage.map((entry) => `${entry.facing}:${entry.kind}`)])).toEqual([
      ['sprint-n', ['n:missing']],
      ['sprint-e', ['e:missing', 'w:missing']],
    ])
  })

  it('groups the mirrored facings under the art they borrow', () => {
    const sheet = ['idle-n', 'idle-ne', 'idle-e', 'idle-se', 'idle-s', 'walk-n', 'walk-e', 'walk-se', 'walk-s']
    const gaps = directionGaps(EIGHT_WAY, sheet, 'walk')
    expect(gaps.map(({ clip, coverage }) => [clip, coverage.map((entry) => [entry.facing, entry.clip, entry.flip])])).toEqual([
      ['walk-ne', [['ne', 'idle-ne', false], ['nw', 'idle-ne', true]]],
    ])
  })
})
