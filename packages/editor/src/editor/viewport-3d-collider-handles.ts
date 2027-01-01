import { Collider, THREE, type Game } from '@waica/engine'
import type { ComponentEditPatch } from './component-edit-mode'
import type { EditorCamera } from './editor-camera'
import { draggedMeasure, type HandleMotion, type HandlePointer } from './viewport-3d-component-drag'
import { disposeObject } from './viewport-3d-helpers'
import { addOverlay } from './viewport-selection-gizmos'

const MARK_RADIUS_PX = 6
const MARK_DIAMETER_PX = 2 * MARK_RADIUS_PX
// As with Move, leave an almost head-on axis to a different camera angle.
const AXIS_HIDE_THRESHOLD = 0.99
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
  if (shape === 'capsule') {
    // The wire draws a sphere when an authored capsule is shorter than its diameter.
    const tip = Math.max(height / 2, radius)
    marks.push({
      name: 'height', axis: new THREE.Vector3(0, 1, 0), at: new THREE.Vector3(0, tip, 0),
      watches: ['shape', 'radius', 'height', 'offset'],
      patch: (delta, step) => ({ height: Math.max(MIN_SIZE, radius * 2, draggedMeasure(2 * (tip + delta), step)) }),
    })
  }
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

interface ScreenMark extends WorldMark {
  screen: THREE.Vector2
  depth: number
  plane: THREE.Plane
}

/** A camera-facing plane through the mark, containing its drag axis. */
function dragPlane(camera: THREE.Camera, { at, direction }: WorldMark): THREE.Plane | null {
  const eye = camera.position.clone().sub(at).normalize()
  const axis = direction.clone().normalize()
  const alignment = eye.dot(axis)
  if (Math.abs(alignment) > AXIS_HIDE_THRESHOLD) return null
  const normal = eye.addScaledVector(axis, -alignment).normalize()
  return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, at)
}

/** Project once for drawing and hit-testing; crowding must not leave invisible hotspots. */
function screenMarks(editor: EditorCamera, collider: Collider, rect: DOMRect): ScreenMark[] {
  const { camera } = editor
  const project = (at: THREE.Vector3): THREE.Vector2 => {
    const ndc = at.clone().project(camera)
    return new THREE.Vector2(rect.left + (ndc.x + 1) * rect.width / 2, rect.top + (1 - ndc.y) * rect.height / 2)
  }
  const marks = worldMarks(collider).flatMap((mark) => {
    const depth = -mark.at.clone().applyMatrix4(camera.matrixWorldInverse).z
    const plane = dragPlane(camera, mark)
    return plane && depth > camera.near && depth < camera.far ? [{ ...mark, depth, plane, screen: project(mark.at) }] : []
  })
  // Keep face marks off the Move center and off one another. Zooming or orbiting exposes them again.
  const center = collider.shape === 'box' ? project(collider.entity.node.localToWorld(new THREE.Vector3(...collider.offset))) : null
  return marks.filter((mark) => (!center || mark.screen.distanceTo(center) > MARK_DIAMETER_PX) &&
    marks.every((other) => mark === other || mark.screen.distanceTo(other.screen) > MARK_DIAMETER_PX))
}

function slideOnAxis(editor: EditorCamera, { at, direction, plane }: ScreenMark) {
  const lengthSq = direction.lengthSq()
  const ray = new THREE.Raycaster()
  return ({ clientX, clientY }: HandlePointer): number | null => {
    const fraction = editor.fractionAt(clientX, clientY)
    if (!fraction) return null
    ray.setFromCamera(new THREE.Vector2(2 * fraction.nx - 1, 1 - 2 * fraction.ny), editor.camera)
    const point = ray.ray.intersectPlane(plane, new THREE.Vector3())
    return point && point.sub(at).dot(direction) / lengthSq
  }
}

function beginSize(editor: EditorCamera, marks: readonly ScreenMark[], pointer: HandlePointer): HandleMotion | null {
  const point = new THREE.Vector2(pointer.clientX, pointer.clientY)
  const mark = marks.find(({ screen }) => screen.distanceTo(point) <= MARK_RADIUS_PX)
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
  let marks: ScreenMark[] = []
  return {
    sync(collider: Collider | null): void {
      if (!collider) {
        marks = []
        for (const mesh of meshes) mesh.visible = false
        return
      }
      const { camera, element } = editor
      const rect = element.getBoundingClientRect()
      marks = rect.width > 0 && rect.height > 0 ? screenMarks(editor, collider, rect) : []
      while (meshes.length < marks.length) {
        const mesh = new THREE.Mesh(new THREE.OctahedronGeometry(1), new THREE.MeshBasicMaterial({ color: 0x9dffd2, depthTest: false, depthWrite: false }))
        mesh.renderOrder = 1
        addOverlay(game, mesh)
        meshes.push(mesh)
      }
      meshes.forEach((mesh, index) => {
        const mark = marks[index]
        mesh.visible = mark !== undefined
        mesh.name = mark ? `waica:editor-collider-size-${mark.name}` : ''
        if (!mark) return
        mesh.position.copy(mark.at)
        mesh.scale.setScalar(MARK_DIAMETER_PX * mark.depth / (rect.height * camera.projectionMatrix.elements[5]))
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
