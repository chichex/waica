import { Collider, THREE, type Game } from '@waica/engine'
import type { ComponentEditPatch } from './component-edit-mode'
import type { EditorCamera } from './editor-camera'
import { draggedMeasure, type HandleMotion, type HandlePointer } from './viewport-3d-component-drag'
import { disposeObject } from './viewport-3d-helpers'
import { addOverlay } from './viewport-selection-gizmos'

const MARK_RADIUS_PX = 6
const MIN_SIZE = Collider.params.size.min
const DIAGONAL = Math.SQRT1_2
const AXES = [0, 1, 2] as const
const FACES = [-1, 1] as const

interface SizeMark {
  name: string
  at: THREE.Vector3
  axis: THREE.Vector3
  patch: (delta: number, step: number | undefined) => ComponentEditPatch
  watches: readonly string[]
}

function boxMarks(collider: Collider): SizeMark[] {
  const size = [...collider.size] as const
  const offset = [...collider.offset] as const
  return AXES.flatMap((index) => FACES.map((side) => {
    const axis = new THREE.Vector3().setComponent(index, side)
    return {
      name: `box-${index}-${side}`,
      axis,
      at: axis.clone().multiplyScalar(size[index] / 2),
      watches: ['shape', 'size', 'offset'],
      patch: (delta, step) => {
        const next = Math.max(MIN_SIZE, draggedMeasure(size[index] + delta, step))
        const resized: [number, number, number] = [...size]
        const center: [number, number, number] = [...offset]
        resized[index] = next
        center[index] += side * (next - size[index]) / 2
        return { size: resized, offset: center }
      },
    }
  }))
}

function sizeMarks(collider: Collider): SizeMark[] {
  const { shape, radius, height } = collider
  if (shape === 'box') return boxMarks(collider)
  if (shape !== 'sphere' && shape !== 'capsule') return []
  const cap = shape === 'capsule' ? height / 2 : Infinity
  const axis = new THREE.Vector3(DIAGONAL, 0, DIAGONAL)
  const marks: SizeMark[] = []
  if (cap >= MIN_SIZE) marks.push({
    name: 'radius', axis, at: axis.clone().multiplyScalar(radius),
    watches: shape === 'capsule' ? ['shape', 'radius', 'height', 'offset'] : ['shape', 'radius', 'offset'],
    patch: (delta, step) => ({ radius: Math.min(cap, Math.max(MIN_SIZE, draggedMeasure(radius + delta, step))) }),
  })
  if (shape === 'capsule') marks.push({
    name: 'height', axis: new THREE.Vector3(0, 1, 0), at: new THREE.Vector3(0, height / 2, 0),
    watches: ['shape', 'radius', 'height', 'offset'],
    patch: (delta, step) => ({ height: Math.max(MIN_SIZE, radius * 2, draggedMeasure(height + 2 * delta, step)) }),
  })
  return marks
}

interface WorldMark extends SizeMark {
  direction: THREE.Vector3
}

/** The main wire's local frame, never the extra shapes' frames. */
function worldMarks(collider: Collider): WorldMark[] {
  const { node } = collider.entity
  node.updateWorldMatrix(true, false)
  const linear = new THREE.Matrix3().setFromMatrix4(node.matrixWorld)
  const offset = new THREE.Vector3(...collider.offset)
  return sizeMarks(collider).map((mark) => ({
    ...mark,
    at: mark.at.add(offset).applyMatrix4(node.matrixWorld),
    direction: mark.axis.clone().applyMatrix3(linear),
  })).filter(({ at, direction }) => at.toArray().every(Number.isFinite) && direction.lengthSq() > 0)
}

/** Drag on a camera-facing plane through the mark and along its world axis. */
function slideOnAxis(editor: EditorCamera, { at, direction }: WorldMark) {
  const lengthSq = direction.lengthSq()
  const normal = editor.camera.position.clone().sub(at)
  normal.addScaledVector(direction, -normal.dot(direction) / lengthSq).normalize()
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, at)
  const ray = new THREE.Raycaster()
  return ({ clientX, clientY }: HandlePointer): number | null => {
    const fraction = editor.fractionAt(clientX, clientY)
    if (!fraction) return null
    ray.setFromCamera(new THREE.Vector2(2 * fraction.nx - 1, 1 - 2 * fraction.ny), editor.camera)
    const point = ray.ray.intersectPlane(plane, new THREE.Vector3())
    return point && point.sub(at).dot(direction) / lengthSq
  }
}

/** Only the visible screen-size marks can start a resize. */
function markAt(editor: EditorCamera, marks: readonly WorldMark[], pointer: HandlePointer): WorldMark | null {
  const { camera, element } = editor
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  let nearest = MARK_RADIUS_PX
  let hit: WorldMark | null = null
  for (const mark of marks) {
    const depth = viewDepth(camera, mark.at)
    if (depth <= camera.near || depth >= camera.far) continue
    const ndc = mark.at.clone().project(camera)
    const x = rect.left + (ndc.x + 1) * rect.width / 2
    const y = rect.top + (1 - ndc.y) * rect.height / 2
    const distance = Math.hypot(x - pointer.clientX, y - pointer.clientY)
    if (distance > nearest) continue
    nearest = distance
    hit = mark
  }
  return hit
}

const viewDepth = (camera: THREE.Camera, at: THREE.Vector3): number => -at.clone().applyMatrix4(camera.matrixWorldInverse).z

function beginSize(editor: EditorCamera, marks: readonly WorldMark[], pointer: HandlePointer): HandleMotion | null {
  const mark = markAt(editor, marks, pointer)
  if (!mark) return null
  const scalarAt = slideOnAxis(editor, mark)
  const start = scalarAt(pointer)
  if (start === null) return null
  return {
    watches: mark.watches,
    follow(next, step) {
      const scalar = scalarAt(next)
      if (scalar === null || !Number.isFinite(scalar)) return null
      return Math.abs(scalar - start) < 1e-8 ? {} : mark.patch(scalar - start, step)
    },
  }
}

export function createColliderHandles(game: Game, editor: EditorCamera) {
  let meshes: THREE.Mesh[] = []
  let marks: WorldMark[] = []
  return {
    sync(collider: Collider | null): void {
      marks = collider ? worldMarks(collider) : []
      if (marks.length === 0) {
        for (const mesh of meshes) mesh.visible = false
        return
      }
      while (meshes.length < marks.length) {
        const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(1), new THREE.MeshBasicMaterial({ color: 0x9dffd2, depthTest: false, depthWrite: false }))
        mesh.renderOrder = 1
        addOverlay(game, mesh)
        meshes.push(mesh)
      }
      const { camera, element } = editor
      const height = element.getBoundingClientRect().height
      meshes.forEach((mesh, index) => {
        const mark = marks[index]
        const depth = mark ? viewDepth(camera, mark.at) : 0
        mesh.visible = depth > camera.near && depth < camera.far && height > 0
        if (!mark || !mesh.visible) return
        mesh.name = `waica:editor-collider-size-${mark.name}`
        mesh.position.copy(mark.at)
        mesh.scale.setScalar(MARK_RADIUS_PX * 2 * depth / (height * camera.projectionMatrix.elements[5]))
      })
    },
    begin: (pointer: HandlePointer): HandleMotion | null => beginSize(editor, marks, pointer),
    dispose(): void {
      for (const mesh of meshes) {
        mesh.removeFromParent()
        disposeObject(mesh)
      }
      meshes = []
    },
  }
}
