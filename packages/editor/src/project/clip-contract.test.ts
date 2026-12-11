import { describe, expect, it } from 'vitest'
import type { DirectionalAnimation, SceneComponentJson } from '@waica/engine'
import { TOPDOWN_ANIMATION } from '@waica/archetype-topdown'
import { characterClipsWarning } from '../editor/inspector/component-meta'
import { clipChoices, clipShortfall, missingClipNames } from './clip-contract'
import { stateIssues, type MachineProps } from './states'

const ISOMETRIC: DirectionalAnimation = {
  directions: ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'],
  fallbacks: { w: { dir: 'e', flip: true }, nw: { dir: 'ne', flip: true }, sw: { dir: 'se', flip: true } },
  contract: { required: ['idle'], fallbacks: { walk: 'idle' } },
}

/** The top-down hero's sheet: s, n and e drawn, w mirrored from e. */
const HERO = ['idle-s', 'idle-n', 'idle-e', 'walk-s', 'walk-n', 'walk-e']

describe('clipShortfall (issue #202)', () => {
  it('finds nothing missing for a clip drawn at every facing the contract draws', () => {
    expect(clipShortfall(HERO, 'walk', TOPDOWN_ANIMATION)).toEqual({ kind: 'none' })
    // attack is drawn for no facing: it plays idle by the contract's state fallback.
    expect(clipShortfall(HERO, 'attack', TOPDOWN_ANIMATION)).toEqual({ kind: 'none' })
  })

  it('names the directional clips a clip drawn for some facings leaves out', () => {
    const sheet = HERO.filter((clip) => clip !== 'walk-n' && clip !== 'walk-e')
    expect(clipShortfall(sheet, 'walk', TOPDOWN_ANIMATION)).toEqual({ kind: 'directions', clips: ['walk-n', 'walk-e'] })
    expect(missingClipNames('walk', clipShortfall(sheet, 'walk', TOPDOWN_ANIMATION))).toEqual(['walk-n', 'walk-e'])
  })

  it('names the whole clip when it plays nowhere, and keeps the literal check without a contract', () => {
    expect(clipShortfall(HERO, 'sprint', TOPDOWN_ANIMATION)).toEqual({ kind: 'clip' })
    expect(missingClipNames('sprint', { kind: 'clip' })).toEqual(['sprint'])
    expect(clipShortfall(HERO, 'walk', undefined)).toEqual({ kind: 'clip' })
    expect(clipShortfall(['walk'], 'walk', undefined)).toEqual({ kind: 'none' })
  })
})

describe('clipChoices (issue #202)', () => {
  it('offers each clip drawn per facing by its plain name first, then the sheet as it is', () => {
    expect(clipChoices(['idle-ne', 'idle-se', 'idle-s', 'walk-ne', 'spin'], ISOMETRIC)).toEqual(['idle', 'walk', 'idle-ne', 'idle-se', 'idle-s', 'walk-ne', 'spin'])
    expect(clipChoices(['idle-s', 'idle'], undefined)).toEqual(['idle-s', 'idle'])
  })
})

const HERO_SPRITE: SceneComponentJson = { type: 'AnimatedSprite', props: { clips: Object.fromEntries(HERO.map((clip) => [clip, { frames: [0] }])) } }
const MACHINE: MachineProps = { role: 'player', initial: 'idle', states: { idle: {}, walk: {}, attack: {}, dead: { clip: 'death' } } }

describe('the editor clip warnings under a directional contract (issue #202)', () => {
  it('raises no warning for the stock top-down hero, whose states resolve by facing', () => {
    expect(characterClipsWarning(HERO_SPRITE, [HERO_SPRITE, { type: 'StateMachine', props: { ...MACHINE } }], TOPDOWN_ANIMATION)).toBeUndefined()
    for (const state of Object.keys(MACHINE.states)) {
      expect(stateIssues(state, MACHINE, HERO, [], TOPDOWN_ANIMATION).map((issue) => issue.text), state).not.toContain('No animation for this state')
    }
  })

  it('names the directional clip a drawn clip lacks, in the inspector and on the state', () => {
    const sheet = HERO.filter((clip) => clip !== 'walk-n')
    const sprite: SceneComponentJson = { type: 'AnimatedSprite', props: { clips: Object.fromEntries(sheet.map((clip) => [clip, { frames: [0] }])) } }
    expect(characterClipsWarning(sprite, [sprite, { type: 'StateMachine', props: { ...MACHINE } }], TOPDOWN_ANIMATION)).toBe('missing clips: walk-n')
    const [issue] = stateIssues('walk', MACHINE, sheet, [], TOPDOWN_ANIMATION)
    expect(issue).toMatchObject({ level: 'warn', text: 'Missing walk-n' })
    expect(issue?.detail).toContain('"walk-n"')
  })

  it('still reads the sheet literally without a contract, as the platformer does', () => {
    expect(characterClipsWarning(HERO_SPRITE, [HERO_SPRITE, { type: 'StateMachine', props: { ...MACHINE } }])).toBe('missing clips: idle, walk, attack, death')
    expect(stateIssues('walk', MACHINE, HERO, []).map((issue) => issue.text)).toContain('No animation for this state')
  })
})
