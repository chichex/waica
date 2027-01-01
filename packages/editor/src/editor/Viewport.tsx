import { forwardRef } from 'react'
import type { CollisionPoint, GameResolution, InputBindings, SceneJson, SceneRegistry, StatValue } from '@waica/engine'
import { useDevViewportPick } from '../dev-hook'
import { DEFAULT_EDITOR_SETTINGS, type GridSettings } from '../project/editor-settings'
import { effectiveGrid } from './effective-grid'
import { useViewport3dSettings, type Viewport3dSettings } from './editor-view-settings'
import type { CopiesBrush } from './model-copies-brush'
import type { TilemapBrushSelection } from './tilemap-brush'
import { usePrefabDrop } from './use-prefab-drop'
import { useViewportGame, useViewportHandle } from './use-viewport-game'
import { useViewportPointer } from './use-viewport-pointer'
import { alignmentSelection } from './viewport-3d-align'
import { navigate3d, useViewport3dShortcuts } from './viewport-3d-keys'
import { isThreeDScene } from './viewport-camera'
import { frameEditView, zoomEditView } from './viewport-game'
import type { TransformChange, ViewportComponentVisibility, ViewportHandle, ViewportLive } from './viewport-live'
import { ViewportGridTools, ViewportNavTools, ViewportTransformTools } from './ViewportTools'

export type { ViewportComponentVisibility, ViewportHandle } from './viewport-live'

const DEFAULT_COMPONENT_VISIBILITY: ViewportComponentVisibility = {
  appearance: true,
  collision: true,
}

interface Props {
  scene: SceneJson
  /**
   * The file `scene` came from. A change means another scene was opened, and
   * only that reloads the live Game; edits keep the same path. Absent on the
   * prefab stage, which has no scene file and remounts by React key instead.
   */
  scenePath?: string
  /** Every project scene by catalog name, so Play can resolve a SceneTransition. */
  sceneCatalog?: Record<string, SceneJson>
  /** Components + project-owned prefabs used to load the scene. */
  registry: SceneRegistry
  /** Structural changes (create/delete) bump the epoch and recreate the game. */
  epoch: number
  mode: 'edit' | 'play'
  /** Project control overrides for play mode (action → key codes). */
  bindings?: InputBindings
  /** Project stats (initial values) for play mode. */
  stats?: Record<string, StatValue>
  /**
   * The archetype's own looping music bed (`ArchetypeManifest.music`, a
   * "waica:" registry uri), started only in Play mode — mirroring what the
   * shipped template's `main.ts` does on boot (review finding 2: Play mode
   * is meant to be the game, and it built its own Game without ever doing
   * this). Absent for archetypes that ship no music.
   */
  music?: string
  /** Initial camera height in world units (zoom still applies). */
  viewHeight?: number
  /** Clear color; the prefab stage tints it so the context reads at a glance. */
  background?: number
  /** Fixed game resolution (Project → game): letterboxes play mode. */
  resolution?: GameResolution
  /** Draws the scene camera's frame gizmo (scene viewports; not the prefab stage). */
  showCamera?: boolean
  /** Grid overlay + snap settings (defaults until the project file loads). */
  grid?: GridSettings
  onGridChange?(next: GridSettings): void
  /** Editor-only visibility of the selected entity's internal viewport layers. */
  componentVisibility?: ViewportComponentVisibility
  tilemapBrush?: TilemapBrushSelection | null
  onTilemapStroke?(name: string, cells: number[]): void
  /** The brush that paints the copies of a Model in a 3D scene (issue #489); omit for none (prefab stage). */
  copiesBrush?: CopiesBrush
  /** Reports the copies a stroke of that brush left, as a scene file holds them, once it ends. */
  onCopiesStroke?: (name: string, copies: string) => void
  /** The project's name: a 3D scene remembers the Editor Camera's pose under it (issue #173 CA-12). */
  project?: string
  /** The selected entity name, or CAMERA_NODE for the scene camera. */
  selected: string | null
  /** Names in the multi-selection; dragging any member moves the whole group. */
  multiSelected?: string[]
  onSelect(name: string | null): void
  /** Shift-click on an entity: toggles it in the multi-selection. */
  onToggleSelect?(name: string): void
  /** Marquee: reports the full selection after an empty-space drag (Shift-drag in 2D). */
  onRangeSelect?(names: string[]): void
  onSelectCamera?(): void
  onMoved(name: string, position: [number, number]): void
  /** Commits a group drag as one undo step (multi-selection moves). */
  onMovedMany?(moves: Array<{ name: string; position: [number, number] }>): void
  /** Reports a scene-camera drag on pointer-up. */
  onCameraMoved?(position: [number, number]): void
  /**
   * Reports a box resize (collision or appearance corner-handle drag) on
   * pointer-up. The dragged corner moves and the opposite one stays pinned,
   * so the box's center shifts too — hence the offset.
   */
  onBoxResized?(
    name: string,
    componentType: string,
    size: [number, number],
    offset: [number, number],
  ): void
  /** Reports a component box offset after its outline is dragged. */
  onBoxMoved?(name: string, componentType: string, offset: [number, number]): void
  /** Reports freeform collision vertices after a polygon handle drag. */
  onPolygonChanged?(name: string, componentType: string, points: CollisionPoint[]): void
  /** Accepts 'waica/prefab' drops (refs) at a 2D point, or a 3D one in a 3D scene; omit to reject drops (prefab stage). */
  onDropPrefab?(ref: string, world: [number, number] | [number, number, number]): void
  /** Commits 3D transform edits together, in one undo step. */
  onTransformed?: (changes: TransformChange[]) => void
  componentEdit?: ViewportLive['componentEdit']
  onComponentEdited?: ViewportLive['onComponentEdited']
  /**
   * The Prefab Stage (issue #297, ADR 0052). In a 3D scene it shows no scene
   * camera and no gizmo or 🎥, since a prefab has neither a camera nor a pose of
   * its own, lights itself while the prefab brings no light, and frames the prefab.
   */
  prefabStage?: boolean
}

interface ChromeProps {
  session: ReturnType<typeof useViewportGame>
  mode: 'edit' | 'play'
  threeD: boolean
  prefabStage: boolean
  showCamera: boolean
  grid: GridSettings
  onGridChange?: (next: GridSettings) => void
  settings3d: Viewport3dSettings
  canAlign: boolean
  canMoveEntity: boolean
}

/** The floating tools over the edit viewport: the grid's (and, in 3D, the helpers toggle and the gizmo's), and navigation. */
function ViewportChrome({ session, mode, threeD, prefabStage, showCamera, grid, onGridChange, settings3d, canAlign, canMoveEntity }: ChromeProps) {
  if (mode !== 'edit') return null
  const { view3dRef } = session
  const helpers = { helpers: settings3d.helpers, onHelpersChange: settings3d.setHelpers }
  return (
    <>
      {onGridChange && <ViewportGridTools grid={grid} onGridChange={onGridChange} threeD={threeD ? helpers : undefined} />}
      {threeD && !prefabStage && <ViewportTransformTools gizmo={settings3d.gizmo} onGizmoChange={settings3d.setGizmo} />}
      {threeD ? (
        <ViewportNavTools
          onZoom={(factor) => view3dRef.current?.zoom(factor)}
          onFrameCamera={prefabStage ? undefined : () => view3dRef.current?.resetToScene()}
          onFrameSelection={() => view3dRef.current?.frameSelection()}
          ground={prefabStage ? { shown: settings3d.ground, onChange: settings3d.setGround } : undefined}
          align={{ canMoveView: canAlign, canMoveEntity, onAlign: (direction) => view3dRef.current?.align(direction) }}
        />
      ) : (
        <ViewportNavTools onZoom={(factor) => zoomEditView(session, factor)} onFrameCamera={showCamera ? () => frameEditView(session) : undefined} />
      )}
    </>
  )
}

export const Viewport = forwardRef<ViewportHandle, Props>(function Viewport(
  { scene, scenePath, sceneCatalog, registry, epoch, mode, bindings, stats, music, viewHeight = 12, background = 0x1a1a2e, resolution, showCamera = false, grid = DEFAULT_EDITOR_SETTINGS.grid, onGridChange, componentVisibility = DEFAULT_COMPONENT_VISIBILITY, tilemapBrush, onTilemapStroke, copiesBrush, onCopiesStroke, project, selected, multiSelected, onSelect, onToggleSelect, onRangeSelect, onSelectCamera, onMoved, onMovedMany, onCameraMoved, onBoxResized, onBoxMoved, onPolygonChanged, onDropPrefab, onTransformed, componentEdit, onComponentEdited, prefabStage = false },
  ref,
) {
  const settings3d = useViewport3dSettings()
  const live = { scene, scenePath, sceneCatalog, registry, bindings, stats, music, resolution, selected, multiSelected, mode, grid: effectiveGrid(scene, grid), componentVisibility, tilemapBrush, copiesBrush, project, helpers3d: settings3d.helpers, stageGround: settings3d.ground, gizmo: settings3d.gizmo, onTransformed, componentEdit, onComponentEdited, prefabStage }
  const session = useViewportGame(live, { epoch, mode, background, showCamera, viewHeight, onSelect })
  const { surfaceRef, uiFrameRef, uiScaleRef, view3dRef } = session
  useViewportHandle(ref, session)
  useDevViewportPick(view3dRef)
  useViewport3dShortcuts(view3dRef, (gizmoMode) => settings3d.setGizmo({ ...settings3d.gizmo, mode: gizmoMode }))
  // A 3D scene is seen through the Editor Camera (ADR 0030): a focusable surface the keyboard navigates.
  const threeD = isThreeDScene(scene)
  const canAlign = alignmentSelection(live) !== null
  const pointer = useViewportPointer(
    { ...session, showCamera },
    { onSelect, onToggleSelect, onRangeSelect, onSelectCamera, onMoved, onMovedMany, onCameraMoved, onBoxResized, onBoxMoved, onPolygonChanged, onTilemapStroke, onCopiesStroke },
    { mode, threeD, scenePath, epoch },
  )
  const drop = usePrefabDrop({ ...session, onDropPrefab })
  const surface = { ref: surfaceRef, className: `ed-viewport ${mode === 'edit' ? 'is-edit' : 'is-play'} ${drop.dropHover ? 'is-dropping' : ''}`, ...pointer.handlers, ...drop.handlers }

  return (
    <>
      {threeD ? (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex -- the 3D view is a keyboard-operated widget (issue #173 CA-11); `application` is ARIA's role for one, which jsx-a11y counts as non-interactive
        <div {...surface} role="application" aria-label="3D viewport" tabIndex={0} onKeyDown={(event) => view3dRef.current && navigate3d(view3dRef.current, event)} />
      ) : (
        <div {...surface} />
      )}
      {pointer.marqueeRect && <div className="ed-marquee" style={pointer.marqueeRect} />}
      {mode === 'edit' && showCamera && !threeD && (
        <div ref={uiFrameRef} className="ed-vp-ui">
          <div ref={uiScaleRef} />
        </div>
      )}
      <ViewportChrome session={session} mode={mode} threeD={threeD} prefabStage={prefabStage} showCamera={showCamera} grid={grid} onGridChange={onGridChange} settings3d={settings3d} canAlign={canAlign} canMoveEntity={canAlign && !prefabStage && onTransformed !== undefined} />
    </>
  )
})
