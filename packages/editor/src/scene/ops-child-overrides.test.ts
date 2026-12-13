import type { SceneJson } from '@waica/engine'
import { expect, it } from 'vitest'
import { clearAllOverrides, countOverrides } from './ops'

// Issue #362, ADR 0061: an instance's overrides of its prefab's children count
// and reset with its own.

it('countOverrides and clearAllOverrides take in the prefab children’s overrides too (ADR 0061)', () => {
  const knights: SceneJson = {
    waicaScene: 3,
    entities: [
      { name: 'Knight', prefab: 'characters/knight', overrides: { Model: { color: 'red' } }, childOverrides: { Blade: { Model: { color: 'gold', scale: 2 } } } },
      { name: 'Squire', prefab: 'characters/knight', childOverrides: { Guard: { Model: { color: 'brass' } } } },
    ],
  }
  expect(knights.entities.map((entity) => countOverrides(entity))).toEqual([3, 1])
  const next = clearAllOverrides(clearAllOverrides(knights, 'Knight'), 'Squire')
  expect(next.entities).toEqual([{ name: 'Knight', prefab: 'characters/knight' }, { name: 'Squire', prefab: 'characters/knight' }])
})
