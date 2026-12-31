// What the editor knows of the copies of a Model (issue #489), for the inspector
// that shows them and for the stage that paints them: both ask here whether the
// brush can be used.
import { readModelCopies, type SceneComponentJson } from '@waica/engine'
import { useModelSkinned } from './glb-clips'

export interface ModelCopiesFacts {
  readonly total: number
  /** Whether it says nothing of copies, and so draws one model. */
  readonly none: boolean
  /** Why no copy can be painted, in words for the person; null when they can. */
  readonly refusal: string | null
}

function refusalOf(components: readonly SceneComponentJson[], skinned: boolean, problem: string | null): string | null {
  if (skinned) return 'this model has a skeleton, and copies are not animated'
  if (components.some(({ type }) => type === 'Animator')) return 'this entity has an Animator, and copies are not animated'
  // A stroke would write over a text that somebody may want to mend.
  return problem && `its copies cannot be read: ${problem}`
}

/** The copies of the Model among an entity's `components`. */
export function useModelCopies(components: readonly SceneComponentJson[]): ModelCopiesFacts {
  const skinned = useModelSkinned(components)
  const copies = components.find(({ type }) => type === 'Model')?.props?.copies ?? ''
  const { places, problem } = readModelCopies(copies)
  return { total: places.length, none: copies === '', refusal: refusalOf(components, skinned, problem) }
}
