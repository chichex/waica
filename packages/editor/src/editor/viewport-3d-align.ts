import { applyTransformJson, boneMatches, THREE, type Entity, type Game, type TransformJson } from '@waica/engine'
import type { EditorCamera } from './editor-camera'
import type { EditorWorld, ViewportLive } from './viewport-live'

export type ViewAlignment = 'entity-to-view' | 'view-to-entity'

/** Alignment needs one authored entity, not the scene camera or a multi-selection. */
export function alignmentSelection({ scene, selected, multiSelected }: Pick<ViewportLive, 'scene' | 'selected' | 'multiSelected'>): string | null {
  if ((multiSelected?.length ?? 0) > 1) return null
  return scene.entities.some(({ name }) => name === selected) ? selected : null
}

/** The parent (or its bone) lends position and rotation; the scale is always the parent's (ADR 0050). */
function parentFrame(parent: Entity, bone: string | null) {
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
  return { matrix: new THREE.Matrix4().compose(position, rotation, scale), rotation }
}

function localViewPose(entity: Entity, camera: THREE.PerspectiveCamera): TransformJson | null {
  const position = camera.position.clone()
  const rotation = camera.quaternion.clone()
  if (entity.parent) {
    const frame = parentFrame(entity.parent, entity.bone)
    const determinant = frame.matrix.determinant()
    if (!Number.isFinite(determinant) || determinant === 0) return null
    position.applyMatrix4(frame.matrix.invert())
    rotation.premultiply(frame.rotation.invert()).normalize()
  }
  const at = position.toArray()
  const { x, y, z } = new THREE.Euler().setFromQuaternion(rotation, 'XYZ')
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
