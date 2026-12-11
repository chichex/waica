// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { renderInspector } from '../inspector-test-support'

afterEach(cleanup)

// Declaring `texture` as a param (validate_project reads it) must not add a
// bulk image picker: an entity's appearance is picked one at a time.
it('keeps appearance textures out of multiselection', () => {
  const components = [{ type: 'Sprite', props: { texture: 'src/art/a.png' } }]
  renderInspector({
    kind: 'multi', sceneName: 'main',
    entities: [{ name: 'First', components }, { name: 'Second', components }],
  })

  expect(screen.getByRole('spinbutton', { name: 'x offset' })).toBeDefined()
  expect(screen.queryByRole('img', { name: 'src/art/a.png' })).toBeNull()
})
