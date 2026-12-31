// What the editor knows of the copies of a Model (issue #489): how many there
// are and whether the brush can paint them, for the inspector that shows it and
// for the Editor, which puts the brush away when it cannot.
import { useMemo } from 'react'
import { readModelCopies, type SceneComponentJson } from '@waica/engine'
import * as ops from '../scene/ops'
import type { EditorState } from './editor-state'
import { useModelSkinned, type GlbClipCache } from './glb-clips'

export interface ModelCopiesFacts {
  /** Null for copies that cannot be read. */
  readonly total: number | null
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

/** The copies of the Model among an entity's `components`, whose file is read through `clips`. */
export function useModelCopies(components: readonly SceneComponentJson[], clips: GlbClipCache | null): ModelCopiesFacts {
  const skinned = useModelSkinned(components, clips)
  const copies = components.find(({ type }) => type === 'Model')?.props?.copies ?? ''
  // Thousands of copies are a long text, and the inspector renders at every key.
  const { places, problem } = useMemo(() => readModelCopies(copies), [copies])
  return { total: problem === null ? places.length : null, none: copies === '', refusal: refusalOf(components, skinned, problem) }
}

/**
 * Puts the copies brush away once its entity is not all there is selected, as
 * when another scene opens, or its Model takes no copies. It is for good: the brush
 * does not come back by itself with the entity or without the reason.
 */
export function useCopiesBrushRelease({ stage, scenes, selection, library }: EditorState, clips: GlbClipCache): void {
  const [brush, setBrush] = stage.copiesBrush
  const [prefabLib] = library.prefabLib
  const entity = scenes.scene && brush.mode !== 'off' ? ops.findEntity(scenes.scene, brush.entity) : undefined
  const { refusal } = useModelCopies(entity ? ops.resolveComponents(entity, prefabLib) : [], clips)
  const isAlone = selection.selected === brush.entity && selection.multi.length <= 1
  // Set while the Editor, whose state it is, renders: neither the stage nor the inspector sees it armed in between.
  if (brush.mode !== 'off' && (!isAlone || refusal !== null)) setBrush({ ...brush, mode: 'off' })
}
