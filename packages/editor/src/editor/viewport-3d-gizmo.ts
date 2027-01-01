// The transform gizmo of the 3D edit view (issue #173 CA-18 to CA-21, ADR
// 0030): three's TransformControls on a pivot that stands for the selection
// (the entity's own pose, or the center of a group's positions). A drag moves
// the live entities as the pivot moves, turns the orbit controls off while it
// lasts, snaps while Ctrl is held, and on release commits every dragged
// entity's transform at once.
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { applyWorldTransformJson, authoredTransform, Collider, THREE, type Entity, type Game } from '@waica/engine'
import type { RefObject } from 'react'
import type { ComponentEditPatch } from './component-edit-mode'
import type { EditorCamera } from './editor-camera'
import { draggedTransforms, rounded, type DraggedEntity, type Pose } from './group-transform'
import { selectedNames } from './viewport-3d-overlays'
import { addOverlay } from './viewport-selection-gizmos'
import type { GizmoSettings } from './editor-view-settings'
import { withoutCarried } from './viewport-entity-gesture'
import { componentOffset, draggedMeasure, type EditableComponent, type HandleMotion, type HandlePointer } from './viewport-3d-component-drag'
import type { TransformChange, ViewportLive } from './viewport-live'

const poseOf = (object: THREE.Object3D): Pose => ({
  position: object.position.clone(),
  quaternion: object.quaternion.clone(),
  scale: object.scale.clone(),
})

/** An entity's pose: its position, and its node's rotation and scale. */
function entityStart(entity: Entity): DraggedEntity {
  return {
    name: entity.name,
    start: { position: entity.position.clone(), quaternion: entity.node.quaternion.clone(), scale: entity.node.scale.clone() },
    rotation: entity.node.rotation.clone(),
  }
}

/** Puts the pivot where the gizmo stands for `entities`: one entity's own pose, or the center of several positions. */
function placePivot(pivot: THREE.Object3D, entities: readonly Entity[]): void {
  const [only] = entities
  if (only && entities.length === 1) {
    pivot.position.copy(only.position)
    pivot.quaternion.copy(only.node.quaternion)
    pivot.scale.copy(only.node.scale)
  } else {
    pivot.position.set(0, 0, 0)
    for (const entity of entities) pivot.position.add(entity.position)
    pivot.position.divideScalar(Math.max(entities.length, 1))
    pivot.quaternion.identity()
    pivot.scale.set(1, 1, 1)
  }
  pivot.updateMatrixWorld()
}

/** Ctrl held: the drag snaps to the steps; released: it moves freely (CA-20). */
function applySnap(controls: TransformControls, settings: GizmoSettings | undefined, snapping: boolean): void {
  const steps = snapping ? settings?.snap : undefined
  controls.setTranslationSnap(steps ? steps.position : null)
  controls.setRotationSnap(steps ? THREE.MathUtils.degToRad(steps.rotation) : null)
  controls.setScaleSnap(steps ? steps.scale : null)
}

/**
 * Ctrl snaps a drag (CA-20): every pointer event and Ctrl key press sets the
 * steps, so a move snaps while Ctrl is held. Installed before TransformControls
 * listens on the element; returns what removes the listeners.
 */
function snapOnCtrl(element: HTMLElement, live: RefObject<ViewportLive>, controls: () => TransformControls | null): () => void {
  const arm = (event: PointerEvent | KeyboardEvent): void => {
    const gizmo = controls()
    if (gizmo) applySnap(gizmo, live.current.gizmo, event.ctrlKey)
  }
  element.addEventListener('pointerdown', arm, { capture: true })
  element.addEventListener('pointermove', arm, { capture: true })
  window.addEventListener('keydown', arm)
  window.addEventListener('keyup', arm)
  return () => {
    element.removeEventListener('pointerdown', arm, { capture: true })
    element.removeEventListener('pointermove', arm, { capture: true })
    window.removeEventListener('keydown', arm)
    window.removeEventListener('keyup', arm)
  }
}

const triple = ([x, y, z]: [number, number, number]): [number, number, number] => [rounded(x), rounded(y), rounded(z)]

/**
 * What a release commits for one dragged entity: a root's transform as
 * dragged; a child's local one (ADR 0050), read back from the live entity the
 * drag moved in the world, rounded the same way.
 */
function committedTransform(game: Game, change: TransformChange): TransformChange {
  const entity = game.find(change.name)
  if (!entity?.parent) return change
  const { position, rotation, scale } = authoredTransform(entity)
  return { name: change.name, transform: { position: triple(position), rotation: triple(rotation), scale: triple(scale) } }
}

/** Whether a pivot is exactly where the drag found it: a click on a handle without moving commits nothing. */
const samePose = (a: Pose, b: Pose): boolean => a.position.equals(b.position) && a.quaternion.equals(b.quaternion) && a.scale.equals(b.scale)

/**
 * A drag's life (CA-18, CA-19, CA-21): grabbed, the orbit controls stop and the
 * selected entities' starts are kept; while the pivot moves, the live entities
 * follow it; released, every dragged transform is committed at once.
 */
interface GizmoScope {
  game: Game
  editor: EditorCamera
  live: RefObject<ViewportLive>
  entityMode: () => boolean
}

function followDrags(gizmo: TransformControls, pivot: THREE.Object3D, scope: GizmoScope): void {
  const { game, editor, live, entityMode } = scope
  let drag: { entities: DraggedEntity[]; pivot: Pose } | null = null
  const dragged = () => (drag ? draggedTransforms(drag.entities, drag.pivot, poseOf(pivot)) : [])
  gizmo.addEventListener('dragging-changed', (event) => {
    if (!entityMode()) return
    const grabbed = event.value === true
    editor.controls.enabled = !grabbed
    if (grabbed) {
      const entities = withoutCarried(selectedNames(live.current).flatMap((name) => game.find(name) ?? []))
      drag = { entities: entities.map(entityStart), pivot: poseOf(pivot) }
      return
    }
    const changes = drag && samePose(drag.pivot, poseOf(pivot)) ? [] : dragged()
    drag = null
    if (changes.length > 0) live.current.onTransformed?.(changes.map((change) => committedTransform(game, change)))
  })
  gizmo.addEventListener('objectChange', () => {
    for (const { name, transform } of dragged()) {
      const entity = game.find(name)
      // World values: a child takes them into its local transform as it is next placed (ADR 0050).
      if (entity) applyWorldTransformJson(entity, transform)
    }
  })
}

const OFFSET_KEYS = ['offsetX', 'offsetY', 'offsetZ'] as const

function moveProps(component: EditableComponent, offset: THREE.Vector3): ComponentEditPatch {
  return component instanceof Collider ? { offset: offset.toArray() } : { offsetX: offset.x, offsetY: offset.y, offsetZ: offset.z }
}

/** Three's internal DOM adapter passes just NDC x/y and button to these methods.
 * Its declarations say PointerEvent, but no other event property is read. */
function gizmoPoint(editor: EditorCamera, pointer: HandlePointer, button: number): PointerEvent | null {
  const at = editor.fractionAt(pointer.clientX, pointer.clientY)
  return at && ({ x: 2 * at.nx - 1, y: 1 - 2 * at.ny, button } as PointerEvent)
}

function placeOffsetPivot(pivot: THREE.Object3D, component: EditableComponent): void {
  pivot.position.copy(component.entity.node.localToWorld(componentOffset(component)))
  pivot.quaternion.copy(component.entity.node.quaternion)
  pivot.scale.setScalar(1)
  pivot.updateMatrixWorld()
}

interface OffsetStart {
  origin: THREE.Vector3
  inverse: THREE.Quaternion
  scale: THREE.Vector3
  local: THREE.Vector3
  axis: string
}

function movedOffset(position: THREE.Vector3, start: OffsetStart, step: number | undefined): THREE.Vector3 {
  const delta = position.clone().sub(start.origin).applyQuaternion(start.inverse)
  const offset = start.local.clone()
  for (const key of ['x', 'y', 'z'] as const) {
    if (start.scale[key] !== 0 && start.axis.includes(key.toUpperCase()) && Math.abs(delta[key]) > 1e-8) {
      offset[key] = draggedMeasure(start.local[key] + delta[key] / start.scale[key], step)
    }
  }
  return offset
}

/** The same Move control, driven by the viewport's captured component gesture instead of DOM listeners. */
function offsetMove(gizmo: TransformControls, pivot: THREE.Object3D, editor: EditorCamera) {
  const hover = (pointer: HandlePointer): void => {
    const point = gizmoPoint(editor, pointer, 0)
    if (point) gizmo.pointerHover(point)
  }
  return {
    hover,
    begin(component: EditableComponent, pointer: HandlePointer): HandleMotion | null {
      const point = gizmoPoint(editor, pointer, 0)
      if (!point) return null
      gizmo.pointerHover(point)
      const axis = gizmo.axis
      if (!axis) return null
      gizmo.getHelper().updateMatrixWorld(true)
      gizmo.pointerDown(point)
      const start = {
        local: componentOffset(component), origin: pivot.position.clone(),
        inverse: pivot.quaternion.clone().invert(), scale: component.entity.node.scale.clone(), axis,
      }
      return {
        watches: component instanceof Collider ? ['offset'] : OFFSET_KEYS,
        follow(pointer, step) {
          const at = gizmoPoint(editor, pointer, -1)
          if (!at) return null
          gizmo.pointerMove(at)
          const offset = movedOffset(pivot.position, start, step)
          if (!offset.toArray().every(Number.isFinite)) {
            placeOffsetPivot(pivot, component)
            return null
          }
          pivot.position.copy(component.entity.node.localToWorld(offset.clone()))
          return moveProps(component, offset)
        },
        end: () => gizmo.pointerUp(null),
      }
    },
  }
}

/** Native listeners belong to entity editing only. In component mode the same control
 * joins the size marks in the viewport's single pointer capture/commit pipeline. */
function gizmoInputMode(gizmo: TransformControls, element: HTMLElement) {
  let editingComponent = false
  return {
    entityMode: (): boolean => !editingComponent,
    set(component: boolean): void {
      if (component === editingComponent) return
      // Don't route an ending component drag through the entity commit path.
      gizmo.pointerUp(null)
      editingComponent = component
      if (component) {
        gizmo.disconnect()
        element.style.touchAction = 'none' // OrbitControls is still connected.
        gizmo.setTranslationSnap(null)
      } else gizmo.connect(element)
    },
  }
}

function syncOffsetPivot(gizmo: TransformControls, pivot: THREE.Object3D, component: EditableComponent | null): void {
  if (!component || !componentOffset(component).toArray().every(Number.isFinite)) {
    gizmo.detach()
    return
  }
  placeOffsetPivot(pivot, component)
  gizmo.setMode('translate')
  gizmo.setSpace('local')
  const { x, y, z } = component.entity.node.scale
  gizmo.showX = x !== 0
  gizmo.showY = y !== 0
  gizmo.showZ = z !== 0
  if (gizmo.object !== pivot) gizmo.attach(pivot)
  gizmo.getHelper().updateMatrixWorld(true)
}

function syncEntityPivot(gizmo: TransformControls, pivot: THREE.Object3D, { entities, settings }: { entities: Entity[]; settings?: GizmoSettings }): void {
  gizmo.showX = gizmo.showY = gizmo.showZ = true
  if (entities.length === 0) {
    if (gizmo.object) gizmo.detach()
    return
  }
  placePivot(pivot, entities)
  if (gizmo.object !== pivot) gizmo.attach(pivot)
  if (settings && gizmo.mode !== settings.mode) gizmo.setMode(settings.mode)
  if (settings && gizmo.space !== settings.space) gizmo.setSpace(settings.space)
}

export type Gizmo3d = ReturnType<typeof createGizmo3d>

export function createGizmo3d(game: Game, editor: EditorCamera, live: RefObject<ViewportLive>) {
  const gizmo = new TransformControls(editor.camera)
  const input = gizmoInputMode(gizmo, editor.element)
  const unsnap = snapOnCtrl(editor.element, live, () => input.entityMode() ? gizmo : null)
  gizmo.connect(editor.element)
  const helper = gizmo.getHelper()
  helper.name = 'waica:editor-gizmo'
  const pivot = new THREE.Object3D()
  pivot.name = 'waica:editor-gizmo-pivot'
  // Editor overlays live on the Emissive layer (the root only: the handles stay on the layer the gizmo raycasts).
  addOverlay(game, helper, pivot)
  followDrags(gizmo, pivot, { game, editor, live, entityMode: input.entityMode })

  return {
    offset: offsetMove(gizmo, pivot, editor),
    /** Once per frame: attached to the selection of an edited 3D scene, in the toolbar's mode and space; else detached. */
    sync(active: boolean, editingComponent: boolean, component: EditableComponent | null): void {
      input.set(editingComponent)
      if (gizmo.dragging) {
        editor.controls.enabled = false
        return
      }
      if (editingComponent) return syncOffsetPivot(gizmo, pivot, component)
      const entities = active ? selectedNames(live.current).flatMap((name) => game.find(name) ?? []) : []
      syncEntityPivot(gizmo, pivot, { entities, settings: live.current.gizmo })
    },
    /** True while the pointer holds or hovers a handle: a click there drags, it does not pick. */
    grabbing: (): boolean => input.entityMode() && (gizmo.dragging || gizmo.axis !== null),
    dispose(): void {
      unsnap()
      gizmo.detach()
      gizmo.dispose()
      helper.removeFromParent()
      pivot.removeFromParent()
    },
  }
}
