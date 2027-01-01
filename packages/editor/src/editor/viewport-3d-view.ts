// The edit view of a 3D scene (issue #173, ADR 0030), one per edit-mode Game:
// the Editor Camera the Game draws through while the live scene is 3D, its
// first pose (remembered for the scene, else the scene camera's), the pose it
// remembers per scene, and the moves the viewport's keys and buttons make.
import { Collider, raycastPick, THREE, type Game, type PickedTarget, type PickTarget, type RaycastPick } from '@waica/engine'
import type { RefObject } from 'react'
import { EditorCamera } from './editor-camera'
import { alignView, type ViewAlignment } from './viewport-3d-align'
import { createColliderHandles } from './viewport-3d-collider-handles'
import { componentTarget, createComponentDrag, type ComponentDrag, type EditableComponent, type HandlePointer } from './viewport-3d-component-drag'
import { createGizmo3d, type Gizmo3d } from './viewport-3d-gizmo'
import { marqueeTargets } from './viewport-3d-marquee'
import { createOverlays3d, selectionBounds, type Overlays3d } from './viewport-3d-overlays'
import { createStageAids3d, type StageAids3d } from './viewport-3d-stage'
import { createCopiesPainter } from './viewport-copies-paint'
import type { ScreenRect } from './viewport-entity-gesture'
import type { ViewportLive } from './viewport-live'
import { loadCameraPose, saveCameraPose, type CameraPose } from './workspace'

/** The pose the editor camera last settled at, per scene path: kept across Game rebuilds. */
export type ScenePoses = Map<string | null, CameraPose>

export interface EditView3dHost {
  live: RefObject<ViewportLive>
  pose: RefObject<ScenePoses>
}

/**
 * The pose the Editor Camera keeps per scene (CA-12): every pose it settles at
 * is remembered for the session, per scene path and stored under the project; seeding a
 * scene takes the scene camera's lens, then this session's pose, else the
 * stored one, else the scene camera's own.
 */
function scenePoseMemory(editor: EditorCamera, host: EditView3dHost) {
  let seeding = false
  const scenePath = (): string | null => host.live.current.scenePath ?? null
  editor.onPoseChange((pose) => {
    if (seeding) return
    const path = scenePath()
    host.pose.current.set(path, pose)
    const project = host.live.current.project
    if (project && path) saveCameraPose(project, path, pose)
  })
  return {
    seed(): void {
      const path = scenePath()
      const project = host.live.current.project
      const kept = host.pose.current.get(path) ?? (project && path ? loadCameraPose(project, path) : null)
      seeding = true
      try {
        editor.adoptSceneCamera(host.live.current.scene.camera)
        if (kept) editor.setPose(kept)
      } finally {
        seeding = false
      }
    },
  }
}

/**
 * Keeps the Game drawing through the Editor Camera while its scene is 3D, and
 * through its own camera while it is 2D; seeds the pose when another scene opens.
 */
function cameraSession(game: Game, editor: EditorCamera, host: EditView3dHost) {
  const memory = scenePoseMemory(editor, host)
  /** The scene path the pose was seeded for; undefined while the live scene is 2D. */
  let seededFor: string | null | undefined
  const lookDistance = (): number => editor.camera.position.distanceTo(editor.controls.target)
  return (): void => {
    const threeD = game.space === '3d'
    editor.controls.enabled = threeD
    if (!threeD) {
      seededFor = undefined
      return
    }
    const path = host.live.current.scenePath ?? null
    if (seededFor !== path) {
      memory.seed()
      seededFor = path
    }
    if (game.camera !== editor.camera) game.cameraRig.setViewCamera(editor.camera, lookDistance)
  }
}

function componentHandles(game: Game, editor: EditorCamera, live: RefObject<ViewportLive>) {
  const sizes = createColliderHandles(game, editor)
  let drag: ComponentDrag | null = null
  const target = () => componentTarget(game, live.current)
  const dragging = (): boolean => drag?.active() ?? false
  return {
    target,
    dragging,
    sync(component: EditableComponent | null): void {
      drag?.validate(live.current)
      if (dragging()) editor.controls.enabled = false
      else drag = null
      sizes.sync(component instanceof Collider ? component : null)
    },
    begin(gizmo: Gizmo3d | null, pointer: HandlePointer): ComponentDrag | null {
      const chosen = target()
      if (!chosen || dragging()) return null
      const motion = (chosen.component instanceof Collider ? sizes.begin(pointer) : null) ?? gizmo?.offset.begin(chosen.component, pointer)
      if (!motion) return null
      drag = createComponentDrag({ game, live: live.current }, chosen, {
        ...motion,
        end() {
          motion.end?.()
          editor.controls.enabled = game.space === '3d' && live.current.mode === 'edit'
        },
      })
      editor.controls.enabled = false
      return drag
    },
    dispose(): void {
      drag?.finish(live.current, false)
      sizes.dispose()
    },
  }
}

export type EditView3d = ReturnType<typeof createEditView3d>

/**
 * The overlays and the gizmo an edited 3D scene draws, built when the live
 * scene first is 3D: a 2D scene (and a 2D prefab stage) pays nothing for them.
 * A 3D Prefab Stage (issue #297) has no gizmo, since a prefab's pose belongs to
 * each instance, and has its key light, ground and first framing instead. The gizmo is
 * let go while the copies brush is armed, which takes the left button (issue #489).
 */
function editAids3d(game: Game, editor: EditorCamera, host: EditView3dHost) {
  const { live } = host
  let overlays: Overlays3d | null = null
  let gizmo: Gizmo3d | null = null
  const stage = stageAidsSession(game, editor, host)
  const copies = createCopiesPainter({ game, editor }, live)
  const handles = componentHandles(game, editor, live)
  const ensureAids = (): void => {
    overlays ??= createOverlays3d(game)
    if (!live.current.prefabStage) gizmo ??= createGizmo3d(game, editor, live)
  }
  return {
    copies,
    editingComponent: (): boolean => handles.target() !== null,
    draggingComponent: handles.dragging,
    beginComponentDrag: (pointer: HandlePointer) => handles.begin(gizmo, pointer),
    hoverComponent: (pointer: HandlePointer): void => {
      if (handles.target() && !handles.dragging()) gizmo?.offset.hover(pointer)
    },
    sync(active: boolean): void {
      if (active) ensureAids()
      const component = handles.target()?.component ?? null
      handles.sync(component)
      overlays?.update(live.current, active, component)
      const painting = copies.sync(active && component === null)
      gizmo?.sync(active && !painting, component !== null, component)
      stage.sync(active && live.current.prefabStage === true)
    },
    targets: (): PickTarget[] => overlays?.targets() ?? [],
    grabbing: (): boolean => gizmo?.grabbing() ?? false,
    dispose(): void {
      handles.dispose()
      stage.dispose()
      gizmo?.dispose()
      overlays?.dispose()
    },
  }
}

function stageAidsSession(game: Game, editor: EditorCamera, host: EditView3dHost) {
  let aids: StageAids3d | null = null
  const dispose = (): void => {
    aids?.dispose()
    aids = null
  }
  return {
    sync(active: boolean): void {
      if (!active) return dispose()
      aids ??= createStageAids3d(game, editor, host)
      aids.sync()
    },
    dispose,
  }
}

function viewNavigation(game: Game, editor: EditorCamera, { live, allowed }: { live: RefObject<ViewportLive>; allowed: () => boolean }) {
  return {
    /** Zooms the Editor Camera by `factor` (the toolbar's ＋ and −). */
    zoom: (factor: number): void => {
      if (allowed()) editor.zoom(factor)
    },
    /** Back to the scene camera's lens and pose (🎥). */
    resetToScene: (): void => {
      if (allowed()) editor.adoptSceneCamera(live.current.scene.camera)
    },
    /** Frames the selection (F); a no-op with none. */
    frameSelection: (): void => {
      const bounds = allowed() ? selectionBounds(game, live.current) : null
      if (bounds) editor.frame(bounds)
    },
  }
}

export function createEditView3d(game: Game, canvas: HTMLCanvasElement, host: EditView3dHost) {
  const editor = new EditorCamera(canvas)
  const syncCamera = cameraSession(game, editor, host)
  const aids = editAids3d(game, editor, host)
  const isActive = (): boolean => game.space === '3d' && host.live.current.mode === 'edit'
  const canNavigate = (): boolean => isActive() && !aids.draggingComponent()
  /** Once per frame: the camera the Game draws through, then the overlays and the gizmo of an edited 3D scene. */
  const sync = (): void => {
    syncCamera()
    aids.sync(isActive())
  }

  sync()
  return {
    camera: editor,
    sync,
    /** True while the live scene is 3D and edited: the moves below apply. */
    isActive,
    /** True while the gizmo holds or hovers a handle: a press there drags it. */
    grabbing: aids.grabbing,
    editingComponent: aids.editingComponent,
    draggingComponent: aids.draggingComponent,
    beginComponentDrag: aids.beginComponentDrag,
    hoverComponent: aids.hoverComponent,
    /** The brush that paints and erases the copies of the selected Model (issue #489). */
    copies: aids.copies,
    /** What a click at a client point hits through the editor camera: a Model, an icon (unless `withIcons` is false), the ground, or nothing (CA-13, CA-14). */
    pick: (clientX: number, clientY: number, withIcons = true): RaycastPick<PickedTarget> | null => {
      const at = isActive() ? editor.fractionAt(clientX, clientY) : null
      const pick = at && raycastPick(editor.camera, at, game.entities, withIcons ? aids.targets() : [])
      if (!withIcons || !pick?.entity) return pick
      // Selection sees empty space past the far plane. If the closest hit is past it, all later hits are too.
      const depth = -new THREE.Vector3().copy(pick.point).applyMatrix4(editor.camera.matrixWorldInverse).z
      return depth <= editor.camera.far ? pick : null
    },
    marquee: (rect: ScreenRect): string[] => isActive() ? marqueeTargets(editor, rect, { entities: game.entities, icons: aids.targets() }) : [],
    align: (direction: ViewAlignment): boolean => canNavigate() && editor.controls.enabled && alignView({ game, live: host.live.current }, editor, direction),
    ...viewNavigation(game, editor, { live: host.live, allowed: canNavigate }),
    dispose: (): void => {
      if (game.camera === editor.camera) game.cameraRig.setViewCamera(null)
      aids.dispose()
      editor.dispose()
    },
  }
}
