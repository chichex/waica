// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ArchetypeContext, resolveArchetype } from '../../project/archetype'
import { usePlatformPathRow } from './platform-path-space'

afterEach(cleanup)

/** The axes the Inspector offers for `value` in a prefab definition (no PlatformPathSpace) of a project of `archetype`. */
function axesFor(archetype: string, value: unknown): readonly string[] {
  let axes: readonly string[] = []
  function Probe() {
    axes = usePlatformPathRow(value).axes
    return null
  }
  render(
    <ArchetypeContext.Provider value={resolveArchetype(archetype)}>
      <Probe />
    </ArchetypeContext.Provider>,
  )
  return axes
}

it('an omitted path in a 3D project prefab offers x, y and z', () => {
  expect(axesFor('third-person', undefined)).toEqual(['x', 'y', 'z'])
})

it('an empty path in a 3D project prefab offers x, y and z', () => {
  expect(axesFor('third-person', [])).toEqual(['x', 'y', 'z'])
})
