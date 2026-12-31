// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ClipDef, PrefabJson, StateJson } from '@waica/engine'
import { ISOMETRIC_ANIMATION } from '@waica/archetype-isometric'
import { TOPDOWN_BUNDLE, TOPDOWN_PREFABS } from '@waica/archetype-topdown'
import { ArchetypeContext, resolveArchetype } from '../project/archetype'
import { installChassisArchetype } from '../project/chassis'
import { machineProps } from '../project/states'
import { renderInspector } from './inspector-test-support'
import { RequiredClips } from './RequiredClips'
import { StateEditorModal } from './StateMachinePanel'
import { defined } from '../../../engine/src/test-support'

// The bundle of the top-down archetype, whose characters every test here draws.
beforeEach(() => installChassisArchetype(TOPDOWN_BUNDLE))
afterEach(cleanup)

const TOPDOWN_HERO = defined(TOPDOWN_PREFABS['characters/player'])

/** The top-down hero with the named clips dropped from its sheet. */
function heroWithout(...drop: string[]): PrefabJson {
  return {
    ...TOPDOWN_HERO,
    components: TOPDOWN_HERO.components.map((component) => {
      if (component.type !== 'AnimatedSprite') return component
      const clips = { ...(component.props?.clips as Record<string, ClipDef>) }
      for (const clip of drop) delete clips[clip]
      return { ...component, props: { ...component.props, clips } }
    }),
  }
}

it('shows no missing clip and no state warning for the stock top-down hero, whose clips resolve by facing (issue #202)', () => {
  renderInspector({ kind: 'prefab', ref: 'characters/player', prefab: TOPDOWN_HERO }, {}, 'topdown')

  expect(screen.queryByText(/missing clips/)).toBeNull()
  expect(screen.queryByTitle(/has no clip named/)).toBeNull()
})

it('names in the inspector the directional clip a top-down sheet lacks (issue #202)', () => {
  renderInspector({ kind: 'prefab', ref: 'characters/player', prefab: heroWithout('walk-n') }, {}, 'topdown')

  expect(screen.getByText('missing clips: walk-n')).toBeDefined()
  expect(screen.getByTitle(/draws "walk" for some facings but has no "walk-n"/)).toBeDefined()
})

const clips = (...names: string[]): Record<string, ClipDef> => Object.fromEntries(names.map((name) => [name, { frames: [0], fps: 8 }]))

it('marks each isometric facing drawn, mirrored, a stand-in or a gap, and lists what to draw (issue #202)', () => {
  render(
    <RequiredClips
      required={['walk', 'attack']}
      clips={clips('idle-n', 'idle-ne', 'idle-e', 'idle-se', 'idle-s', 'walk-n', 'walk-e', 'walk-se', 'walk-s')}
      animation={ISOMETRIC_ANIMATION}
    />,
    { reactStrictMode: true },
  )

  const table = screen.getByRole('table')
  expect(within(table).getAllByRole('columnheader').map((header) => header.textContent)).toEqual(['clip', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'])
  expect(within(table).getByRole('cell', { name: 'walk n: draws walk-n' }).textContent).toBe('✓')
  expect(within(table).getByRole('cell', { name: 'walk w: plays walk-e mirrored' }).textContent).toBe('⇋')
  // A gap says so in its name, not only in its color.
  const gap = within(table).getByRole('cell', { name: 'walk ne: plays idle-ne instead — missing, draw walk-ne' })
  expect(gap.className).toContain('is-gap')
  expect(gap.title).toBe('plays idle-ne instead — missing, draw walk-ne')
  // attack is drawn for no facing: its idle stands in on purpose, not a gap.
  expect(within(table).getByRole('cell', { name: 'attack s: plays idle-s instead' }).className).not.toContain('is-gap')
  expect(screen.getByText('missing: walk-ne')).toBeDefined()
  // A missing facing plays a stand-in: the whole-clip hint would contradict the table.
  expect(screen.getByText('a missing facing plays another state’s animation, or keeps the current one')).toBeDefined()
  expect(screen.queryByText(/keeps the previous animation/)).toBeNull()
})

it('keeps one ✓ or ✗ row per clip without a contract (issue #202)', () => {
  render(<RequiredClips required={['walk', 'jump']} clips={clips('walk')} />, { reactStrictMode: true })

  expect(screen.queryByRole('table')).toBeNull()
  expect(screen.getByText('✓')).toBeDefined()
  expect(screen.getByText('✗ missing')).toBeDefined()
  expect(screen.getByText('a state without its clip keeps the previous animation at runtime')).toBeDefined()
  expect(screen.queryByText(/a missing facing/)).toBeNull()
})

function renderState(state: string, clips: string[]): void {
  const machine = machineProps(defined(defined(TOPDOWN_HERO.components.find((component) => component.type === 'StateMachine'))))
  render(
    <ArchetypeContext.Provider value={resolveArchetype('topdown')}>
      <StateEditorModal
        title="characters/player"
        machine={machine}
        state={state}
        clips={clips}
        readClips={[]}
        inputActions={[]}
        stateFiles={[]}
        onCreateFile={vi.fn<(state: string) => void>()}
        onSave={vi.fn<(patch: { states: Record<string, StateJson>; initial: string }) => void>()}
        onCancel={vi.fn<() => void>()}
      />
    </ArchetypeContext.Provider>,
    { reactStrictMode: true },
  )
}

it('offers in the state editor the clips drawn per facing by name, and does not flag the one the state names (issue #202)', () => {
  renderState('dead', ['idle-s', 'idle-n', 'idle-e', 'death-s', 'death-n', 'death-e'])

  const select = screen.getByRole('combobox', { name: 'animation' })
  expect(within(select).getAllByRole('option').map((option) => option.textContent)).toEqual([
    // The state plays "death"; a "dead" clip it does not use is missing, as before.
    'same name (dead) — missing',
    'idle',
    'death',
    'idle-s',
    'idle-n',
    'idle-e',
    'death-s',
    'death-n',
    'death-e',
  ])
  expect(select).toHaveProperty('value', 'death')
  expect(screen.queryByText(/No animation for this state|Missing/)).toBeNull()
})

it('warns in the state editor about the directional clip a drawn clip lacks (issue #202)', () => {
  renderState('walk', ['idle-s', 'idle-n', 'idle-e', 'walk-s', 'walk-e'])

  expect(screen.getByText(/Missing walk-n — facing that way/)).toBeDefined()
})
