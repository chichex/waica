import { useState } from 'react'
import type { SceneSpace } from '@waica/engine'
import { archetypeSpace } from '../project/chassis'
import type { EditorCore } from './editor-commits'
import { stageEpoch } from './editor-state'
import type { BlendPreview } from './inspector/blend-preview'
import type { InspectorSelection } from './Inspector'
import { inspectorSelection } from './inspector-selection'
import { refBase } from './PrefabPanels'
import type { ViewportAccess } from './use-viewport-handle'

/** Why the open view cannot preview a blend on the stage, or null when it can. */
function unavailableReason(mode: 'edit' | 'play', selection: InspectorSelection, prefabSpace: SceneSpace): string | null {
  if (mode === 'play') return 'Preview runs in edit mode.'
  // The Prefab Stage is in the archetype's space (issue #297): a 2D one draws no Model.
  if (selection?.kind === 'prefab') return prefabSpace === '3d' ? null : 'A 2D prefab stage has no live Animator to preview on.'
  if (selection?.kind !== 'entity') return 'Nothing on the stage to preview on.'
  return selection.space === '3d' ? null : 'A 2D scene has no live Animator to preview on.'
}

/** The stage entity a preview plays on, and the view it belongs to: a scene entity, or the prefab alone on its stage. */
function previewSubject(core: EditorCore, selection: InspectorSelection): { entity: string | null; view: string } {
  if (selection?.kind === 'prefab') return { entity: refBase(selection.ref), view: `prefab:${selection.ref}` }
  return { entity: selection?.kind === 'entity' ? selection.entity.name : null, view: core.scenes.openScenePath ?? '' }
}

/**
 * The Inspector's blend preview over the stage (issue 205 CA-21): the scene
 * entity it shows, or the prefab on the Prefab Stage (issue #297), through the
 * stage's handle, in edit mode. Its session changes with the entity, the
 * scene or prefab, the mode and every stage rebuild, so a running preview ends
 * with any of them. The stage runs one preview at a time: `active` names its
 * blend, and starting another takes its place.
 */
export function useBlendPreview(core: EditorCore, viewport: ViewportAccess): BlendPreview {
  const [running, setRunning] = useState<{ session: string; blend: string } | null>(null)
  const selection = inspectorSelection(core)
  const { entity, view } = previewSubject(core, selection)
  const session = [view, entity ?? '', core.view.mode, stageEpoch(core)].join('|')
  const unavailable = unavailableReason(core.view.mode, selection, archetypeSpace(core.code.archetype))
  return {
    session,
    unavailable,
    active: running?.session === session ? running.blend : null,
    start: (blend, param, value) => {
      const handle = viewport()
      if (entity === null || unavailable !== null || !handle) return 'not-loaded'
      const refusal = handle.previewBlend({ entity, blend, param, value })
      if (refusal === null) setRunning((current) => (current?.session === session && current.blend === blend ? current : { session, blend }))
      return refusal
    },
    stop: (blend) => {
      if (entity !== null) viewport()?.stopBlendPreview({ entity, blend })
      setRunning((current) => (current?.blend === blend ? null : current))
    },
  }
}
