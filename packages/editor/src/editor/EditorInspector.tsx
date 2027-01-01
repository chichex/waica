import type { ComponentProps, ReactNode } from 'react'
import type { InputBindings } from '@waica/engine'
import { DEFAULT_GAME_SETTINGS } from '../project/game'
import { reportRejection } from '../report-rejection'
import { useBlendPreview } from './blend-preview-session'
import { componentEditOwner } from './component-edit-mode'
import { createRoleFile } from './code-file-commands'
import type { EditorCore } from './editor-commits'
import { EMPTY_STATS } from './EditorCenter'
import { Inspector } from './Inspector'
import { BlendPreviewContext } from './inspector/blend-preview'
import { entityComponentHandlers, entityPropHandlers, entityTransformHandlers, overrideHandlers } from './inspector-entity-handlers'
import { prefabAppearanceHandlers, prefabPropHandlers } from './inspector-prefab-handlers'
import { inspectorSelection } from './inspector-selection'
import { entityMachinePatch } from './modal-commands'
import { prefabMachinePatch } from './prefab-commands'
import { deleteEntities, renameEntity } from './scene-entity-commands'
import type { ViewportAccess } from './use-viewport-handle'

const EMPTY_ACTIONS: InputBindings = {}

/** The right panel: the Inspector for whatever is open or picked, wired to the editor's commits and the stage's blend preview. */
export function EditorInspector({ core, viewport }: { core: EditorCore; viewport: ViewportAccess }) {
  const { art } = core
  const [prefabLib] = core.library.prefabLib
  const [uiLib] = core.library.uiLib
  const [visibility, setVisibility] = core.stage.visibility
  const [, setAnimTarget] = core.modals.animTarget
  const [, setStateTarget] = core.modals.stateTarget
  return (
    <BlendPreviewProvider core={core} viewport={viewport}>
      <Inspector
        selection={inspectorSelection(core)}
        prefabs={prefabLib}
        art={art.art}
        textureFiles={art.loads === 0 ? undefined : art.textureFiles}
        uiPieces={Object.keys(uiLib)}
        urlFor={art.urlFor}
        onImportArt={art.importArt}
        viewportVisibility={visibility}
        onViewportVisibility={(role, visible) => setVisibility((current) => ({ ...current, [role]: visible }))}
        onRename={(from, to) => renameEntity(core, from, to)}
        onDelete={(name) => deleteEntities(core, [name])}
        onOpenPrefab={(ref) => core.view.openView({ kind: 'prefab', ref })}
        onEditAnimation={setAnimTarget}
        onMachinePatch={(name, patch) => entityMachinePatch(core, name, patch)}
        onPrefabMachinePatch={(ref, patch) => prefabMachinePatch(core, ref, patch)}
        onCreateRoleFile={(role) => reportRejection(createRoleFile(core, role), 'create role file')}
        onEditState={setStateTarget}
        {...projectProps(core)}
        {...brushProps(core)}
        viewEdit={viewEditProps(core)}
        {...entityPropHandlers(core, viewport)}
        {...entityTransformHandlers(core, viewport)}
        {...entityComponentHandlers(core, viewport)}
        {...overrideHandlers(core, viewport)}
        {...prefabPropHandlers(core, viewport)}
        {...prefabAppearanceHandlers(core)}
      />
    </BlendPreviewProvider>
  )
}

/** The stage's blend preview for the Inspector beneath it (issue 205 CA-21): it owns which blend's preview runs. */
function BlendPreviewProvider({ core, viewport, children }: { core: EditorCore; viewport: ViewportAccess; children: ReactNode }) {
  return <BlendPreviewContext.Provider value={useBlendPreview(core, viewport)}>{children}</BlendPreviewContext.Provider>
}

/** The brushes that the Inspector arms and the stage paints with: a tilemap's, and the one of the copies of a Model. */
function brushProps(core: EditorCore) {
  const [tilemapBrush, onTilemapBrush] = core.stage.tilemapBrush
  const [copiesBrush, onCopiesBrush] = core.stage.copiesBrush
  return { tilemapBrush, onTilemapBrush, copiesBrush, onCopiesBrush } satisfies Partial<ComponentProps<typeof Inspector>>
}

function viewEditProps(core: EditorCore): ComponentProps<typeof Inspector>['viewEdit'] {
  const owner = componentEditOwner(core)
  if (!owner) return undefined
  const [mode, setMode] = core.stage.componentEdit
  return {
    active: mode?.type,
    toggle: (type) => setMode((current) => current?.type === type ? null : { scenePath: owner.scenePath, entity: owner.entity.name, type }),
  }
}

/** The project facts the Inspector's forms offer: stats, actions, bone maps, code files and game settings. */
function projectProps(core: EditorCore) {
  const { settings, code, art } = core
  return {
    boneMaps: art.boneMaps,
    onRefreshBoneMaps: art.refreshBoneMaps,
    stats: settings.stats ?? EMPTY_STATS,
    actions: settings.controls ?? EMPTY_ACTIONS,
    pixelsPerUnit: settings.gameSettings?.pixelsPerUnit ?? DEFAULT_GAME_SETTINGS.pixelsPerUnit,
    resolution: settings.gameSettings?.resolution ?? DEFAULT_GAME_SETTINGS.resolution,
    sceneCamera: core.scenes.scene?.camera,
    sceneRender: core.scenes.scene?.render,
    stateFiles: code.stateFiles,
    roleFiles: code.roleFiles,
  } satisfies Partial<ComponentProps<typeof Inspector>>
}
