// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { renderInspector } from '../inspector-test-support'

afterEach(cleanup)

/** Two entities whose Animators list one file, each through the bone map named. */
function selectWith(first: string, second: string): void {
  const entityWith = (name: string, boneMap: string) => ({
    name,
    components: [{ type: 'Animator', props: { animationFiles: [{ file: 'src/art/moves.glb', boneMap }] } }],
  })
  renderInspector({ kind: 'multi', sceneName: 'main', entities: [entityWith('First', first), entityWith('Second', second)] })
}

it('tells lists with the same file and bone map from mixed ones (issue #449)', () => {
  selectWith('mixamo', 'mixamo')
  expect(screen.queryByText(/Animation files.*mixed/i)).toBeNull()
  cleanup()
  selectWith('mixamo', 'other')
  expect(screen.getByText(/Animation files.*mixed/i)).toBeDefined()
})
