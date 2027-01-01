import { applyTransformJson, boneMatches, childLocalMatrix, childWorldMatrix, THREE, type ChildFrame, type Entity, type Game, type TransformJson } from '@waica/engine'
import type { EditorCamera } from './editor-camera'
import type { EditorWorld, ViewportLive } from './viewport-live'

export type ViewAlignment = 'entity-to-view' | 'view-to-entity'

/** Alignment needs one authored entity, not the scene camera or a multi-selection. */
export function alignmentSelection({ scene, selected, multiSelected }: Pick<ViewportLive, 'scene' | 'selected' | 'multiSelected'>): string | null {
  if ((multiSelected?.length ?? 0) > 1) return null
  return scene.entities.some(({ name }) => name === selected) ? selected : null
}

/** The parent (or its bone) lends position and rotation; the scale is always the parent's (ADR 0050). */
function parentFrame(parent: Entity, bone: string | null): ChildFrame {
  const position = parent.position.clone()
  const rotation = parent.node.quaternion.clone()
  const scale = parent.scale
  if (bone) {
    const keptName = (node: THREE.Object3D): string => typeof node.userData.name === 'string' ? node.userData.name : ''
    const match = boneMatches(parent.node.children, bone, keptName).next().value
    if (match) {
      match.updateWorldMatrix(true, false)
      match.matrixWorld.decompose(position, rotation, new THREE.Vector3())
    }
  }
  return { matrix: new THREE.Matrix4().compose(position, rotation, scale), swapsAxes: false }
}

/** Reject a pose if the engine's TRS round trip would shear it and miss the requested rotation. */
function facesView(world: THREE.Matrix4, target: THREE.Quaternion): boolean {
  const rotation = new THREE.Quaternion()
  world.decompose(new THREE.Vector3(), rotation, new THREE.Vector3())
  return Math.abs(rotation.lengthSq() - 1) < 1e-6 && rotation.normalize().angleTo(target) < 1e-6
}

function childViewPose(camera: THREE.PerspectiveCamera, frame: ChildFrame, scale: THREE.Vector3) {
  const determinant = frame.matrix.determinant()
  if (!Number.isFinite(determinant) || determinant === 0) return null
  const signs = new THREE.Vector3(Math.sign(scale.x), Math.sign(scale.y), Math.sign(scale.z))
  // Three puts the world reflection on X; also cancel each signed local scale before solving the local rotation.
  signs.x *= Math.sign(determinant) * signs.x * signs.y * signs.z
  const view = new THREE.Matrix4().compose(camera.position, camera.quaternion, signs)
  const local = childLocalMatrix(frame, view, new THREE.Matrix4())
  const position = new THREE.Vector3()
  const quaternion = new THREE.Quaternion()
  local.decompose(position, quaternion, new THREE.Vector3())
  local.compose(position, quaternion.normalize(), scale)
  const world = childWorldMatrix(frame, local, new THREE.Matrix4())
  return facesView(world, camera.quaternion) ? { position, quaternion } : null
}

function localViewPose(entity: Entity, camera: THREE.PerspectiveCamera): TransformJson | null {
  const { parent, local } = entity
  const pose = parent && local ? childViewPose(camera, parentFrame(parent, entity.bone), local.scale) : camera
  if (!pose) return null
  const at = pose.position.toArray()
  const { x, y, z } = new THREE.Euler().setFromQuaternion(pose.quaternion, 'XYZ')
  const deg = (angle: number): number => THREE.MathUtils.radToDeg(angle) + 0
  const angles: [number, number, number] = [deg(x), deg(y), deg(z)]
  return [...at, ...angles].every(Number.isFinite) ? { position: at, rotation: angles } : null
}

function placeAtView({ live }: EditorWorld, entity: Entity, editor: EditorCamera): boolean {
  if (live.prefabStage || !live.onTransformed) return false
  const transform = localViewPose(entity, editor.camera)
  if (!transform) return false
  applyTransformJson(entity, transform)
  live.onTransformed([{ name: entity.name, transform }])
  return true
}

function selectedEntity(game: Game, live: ViewportLive): Entity | undefined {
  const name = alignmentSelection(live)
  const entity = name === null ? undefined : game.find(name)
  return entity?.alive ? entity : undefined
}

/** The shared actions for the Align menu and its shortcuts. */
export function alignView(world: EditorWorld, editor: EditorCamera, direction: ViewAlignment): boolean {
  const entity = selectedEntity(world.game, world.live)
  if (!entity) return false
  if (direction === 'entity-to-view') return placeAtView(world, entity, editor)
  return editor.lookFrom(entity.position, entity.node.quaternion)
}
