import { useEffect, useState } from 'react'
import { resolveSceneSpace } from '@waica/engine'
import { findEntity, resolveComponents } from '../scene/ops'
import type { EditorState } from './editor-state'

export type ViewEditableComponent = 'Collider' | 'PointLight' | 'SpotLight'
export type ComponentEditPatch = Record<string, number | [number, number, number]>

export interface ComponentEditMode {
  scenePath: string
  entity: string
  type: ViewEditableComponent
}

export function isViewEditableComponent(type: string): type is ViewEditableComponent {
  return type === 'Collider' || type === 'PointLight' || type === 'SpotLight'
}

type SelectionContext = Pick<EditorState, 'scenes' | 'selection' | 'view'>
type ModeContext = SelectionContext & Pick<EditorState, 'library'>

function editingDisplayedScene({ scenes, view }: SelectionContext): boolean {
  return view.mode === 'edit' && view.view?.kind === 'scene' && view.view.path === scenes.loadedScenePath && !scenes.sceneSwitching
}

/** The displayed scene and single entity that may enter component edit mode. */
export function componentEditOwner(context: SelectionContext) {
  const { loadedScenePath, scene } = context.scenes
  const { selected, multi } = context.selection
  if (!loadedScenePath || !scene || !selected || multi.length > 1) return null
  if (!editingDisplayedScene(context) || resolveSceneSpace(scene.render) !== '3d') return null
  const entity = findEntity(scene, selected)
  return entity && { scenePath: loadedScenePath, entity }
}

function stillSelected(mode: ComponentEditMode, context: ModeContext): boolean {
  const owner = componentEditOwner(context)
  if (owner?.scenePath !== mode.scenePath || owner.entity.name !== mode.entity) return false
  return resolveComponents(owner.entity, context.library.prefabLib[0]).some(({ type }) => type === mode.type)
}

/** A transient editor mode, never restored by undo, reselecting or reopening. */
export function useComponentEditMode(context: ModeContext) {
  const [mode, setMode] = useState<ComponentEditMode | null>(null)
  if (mode && !stillSelected(mode, context)) setMode(null)
  useEffect(() => {
    if (!mode) return
    const escape = (event: KeyboardEvent): void => {
      // An open modal owns Escape: it closes first and the mode stays.
      if (event.key !== 'Escape' || document.querySelector('[aria-modal="true"]')) return
      event.preventDefault()
      event.stopPropagation()
      setMode(null)
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [mode])
  return [mode, setMode] as const
}
