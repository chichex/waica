import type { CollisionPoint, Game, GameResolution, InputBindings, SceneJson, SceneRegistry, StatValue, TransformJson } from '@waica/engine'
import type { GridSettings } from '../project/editor-settings'
import type { ComponentEditMode, ComponentEditPatch } from './component-edit-mode'
import type { GizmoSettings } from './editor-view-settings'
import type { CopiesBrush } from './model-copies-brush'
import type { TilemapBrushSelection } from './tilemap-brush'
import type { BlendPreviewRefusal, BlendPreviewTarget } from './viewport-blend-preview'

export interface ViewportHandle {
  /** Applies a prop change to the live instance (without recreating the game). */
  applyProp(entity: string, componentType: string, key: string, value: unknown): void
  applyMove(entity: string, x: number, y: number): void
  /** Applies a 3D scene's position, rotation (degrees) or scale edit to the live entity. */
  applyTransform(entity: string, patch: TransformJson): void
  /** The live Game instance, or null before the first mount effect runs. */
  game(): Game | null
  /**
   * Plays the target's blend with its param at its value on the entity's live
   * Animator, one step per frame, in edit mode only (issue 205 CA-21); null
   * when it does, else why it cannot now.
   */
  previewBlend(target: BlendPreviewTarget): BlendPreviewRefusal | null
  /** Ends the running blend preview when it is this entity's blend: its Animator back as a fresh stage starts. */
  stopBlendPreview(which: { entity: string; blend: string }): void
}

export interface ViewportComponentVisibility {
  appearance: boolean
  collision: boolean
}

/**
 * The latest committed Viewport props the game loop and pointer handlers read
 * live, without rebuilding the Game. Written after commit (never during
 * render), before the passive effects that build or reload the Game.
 */
export interface ViewportLive {
  scene: SceneJson
  scenePath?: string
  sceneCatalog?: Record<string, SceneJson>
  registry: SceneRegistry
  bindings?: InputBindings
  stats?: Record<string, StatValue>
  music?: string
  resolution?: GameResolution
  selected: string | null
  multiSelected?: string[]
  mode: 'edit' | 'play'
  /** The project grid with the scene's projection applied (effectiveGrid). */
  grid: GridSettings
  componentVisibility: ViewportComponentVisibility
  tilemapBrush?: TilemapBrushSelection | null
  /** The brush that paints the copies of a Model in a 3D scene (issue #489); absent on the Prefab Stage. */
  copiesBrush?: CopiesBrush
  /** The project's name: its 3D scenes remember the editor camera's pose under it (issue #173 CA-12). */
  project?: string
  /** Draws the 3D helpers (camera frustum, lights, colliders) in edit mode; the icons do not follow it (issue #173 CA-17). */
  helpers3d?: boolean
  /** Shows the shadow-catching ground on the 3D Prefab Stage. */
  stageGround?: boolean
  /** The 3D gizmo's mode, space and snap steps (issue #173 CA-18, CA-20). */
  gizmo?: GizmoSettings
  /** Commits the transforms a released gizmo drag left (issue #173 CA-19, CA-21). */
  onTransformed?: (changes: TransformChange[]) => void
  componentEdit?: ComponentEditMode | null
  onComponentEdited?: (target: ComponentEditMode, props: ComponentEditPatch) => void
  /**
   * The Prefab Stage (issue #297): in 3D it has no scene camera to show and no
   * gizmo, lights itself while the prefab brings no light, and frames the prefab.
   */
  prefabStage?: boolean
}

/** One entity's transform after a gizmo drag, as scene JSON. */
export interface TransformChange {
  name: string
  transform: TransformJson
}

/** The editor's own pan/zoom, kept across Game rebuilds and scene swaps. */
export interface EditCamera {
  x: number
  y: number
  view: number
}

/** The live Game together with the props it is being edited under. */
export interface EditorWorld {
  game: Game
  live: ViewportLive
}

/** The pointer during a drag: its world point and whether Shift inverts snapping. */
export interface DragPointer {
  point: CollisionPoint
  shiftKey: boolean
}
