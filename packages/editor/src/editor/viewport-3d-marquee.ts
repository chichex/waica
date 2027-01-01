import { Model, THREE, type Entity, type PickTarget } from '@waica/engine'
import type { EditorCamera } from './editor-camera'
import { selectableEntity } from './prefab-groups'
import type { ScreenRect } from './viewport-entity-gesture'

/** Intersects the marquee with the camera's draw area, then tests world points against it. */
function centreTest(editor: EditorCamera, rect: ScreenRect): (point: THREE.Vector3) => boolean {
  const camera = editor.camera
  camera.updateMatrixWorld()
  const from = editor.fractionAt(rect.left, rect.top)
  const to = editor.fractionAt(rect.left + rect.width, rect.top + rect.height)
  if (!from || !to) return () => false
  const left = Math.max(0, from.nx) * 2 - 1
  const right = Math.min(1, to.nx) * 2 - 1
  const top = 1 - Math.max(0, from.ny) * 2
  const bottom = 1 - Math.min(1, to.ny) * 2
  return (point) => {
    // Camera-space depth works with either backend's projection convention.
    const depth = -point.applyMatrix4(camera.matrixWorldInverse).z
    if (!(depth >= camera.near && depth <= camera.far)) return false
    point.applyMatrix4(camera.projectionMatrix)
    return point.x >= left && point.x <= right && point.y >= bottom && point.y <= top
  }
}

type Drawable = THREE.Mesh | THREE.Line | THREE.Points

function localBounds(object: Drawable): THREE.Box3 | null {
  if (object instanceof THREE.InstancedMesh) {
    if (!object.boundingBox) object.computeBoundingBox()
    return object.boundingBox
  }
  const geometry = object.geometry
  if (!geometry.boundingBox) geometry.computeBoundingBox()
  return geometry.boundingBox
}

/** Measures the current pose rather than the cached box of an earlier animation frame. */
function includePosedMesh(bounds: THREE.Box3, mesh: THREE.Mesh, point: THREE.Vector3): void {
  const positions = mesh.geometry.getAttribute('position')
  for (let index = 0; index < (positions?.count ?? 0); index += 1) {
    bounds.expandByPoint(mesh.getVertexPosition(index, point).applyMatrix4(mesh.matrixWorld))
  }
}

/** Measures the version the Model draws, ignoring hidden branches and without changing its cached skin bounds. */
function drawnBounds(root: THREE.Object3D, bounds: THREE.Box3): THREE.Box3 {
  const scratch = new THREE.Box3()
  const point = new THREE.Vector3()
  root.updateWorldMatrix(true, false)
  root.updateMatrixWorld(true)
  bounds.makeEmpty()
  root.traverseVisible((object) => {
    if (object instanceof THREE.SkinnedMesh) includePosedMesh(bounds, object, point)
    else if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
      const box = localBounds(object)
      if (box) bounds.union(scratch.copy(box).applyMatrix4(object.matrixWorld))
    }
  })
  return bounds
}

/** A prefab Child and each of its Models are measured separately; painted copies are not selection targets. */
function hasModelCentre(entity: Entity, inside: (point: THREE.Vector3) => boolean): boolean {
  const bounds = new THREE.Box3()
  const point = new THREE.Vector3()
  return entity.components.some((model) => {
    if (!(model instanceof Model) || !model.root || model.copies !== '' || model.drawnVersion === 'none') return false
    return !drawnBounds(model.root, bounds).isEmpty() && inside(bounds.getCenter(point))
  })
}

/** Picks by the projected centre of a Model or an icon, without testing for occluders. */
export function marqueeTargets(editor: EditorCamera, rect: ScreenRect, targets: { entities: readonly Entity[]; icons: readonly PickTarget[] }): string[] {
  const inside = centreTest(editor, rect)
  const names = new Set<string>()
  for (const entity of targets.entities) {
    if (entity.alive && hasModelCentre(entity, inside)) names.add(selectableEntity(entity).name)
  }
  const point = new THREE.Vector3()
  for (const { entity, object } of targets.icons) {
    if (entity !== 'camera' && entity.alive && inside(object.getWorldPosition(point))) names.add(selectableEntity(entity).name)
  }
  return [...names]
}
