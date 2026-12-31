// Test support for the retargeting tests (issue #449), excluded from builds:
// two small humanoids that differ in names, rest pose, bone frames and size,
// built in the test, and clips keyed by how each bone turns in the world.
import * as THREE from 'three/webgpu'
import { gltfNodeName, type BoneMap } from './assets/glb-document.js'
import { defined } from './test-support.js'

type Triple = readonly [number, number, number]

/** One bone at rest, placed in the world. */
export interface TestBone {
  readonly at: Triple
  /** The bone it hangs from; the top one hangs from the armature. */
  readonly parent?: string
  /** How its own frame is turned in the world, as Euler angles: two rigs seldom agree on it. */
  readonly turn?: Triple
}

/** A skeleton's bones by the names a glb gives them, each after the one it hangs from. */
export type TestSkeleton = Readonly<Record<string, TestBone>>

/** The clip library's humanoid: 1 tall at the hips, arms down. */
export const LIBRARY: TestSkeleton = {
  pelvis: { at: [0, 1, 0] },
  'spine.01': { at: [0, 1.2, 0], parent: 'pelvis' },
  'spine.02': { at: [0, 1.4, 0], parent: 'spine.01', turn: [0, 0.4, 0] },
  'upperarm.l': { at: [0.2, 1.45, 0], parent: 'spine.02', turn: [0, 0, Math.PI] },
  'lowerarm.l': { at: [0.2, 1.15, 0], parent: 'upperarm.l', turn: [0.2, 0, Math.PI] },
  'hand.l': { at: [0.2, 0.9, 0], parent: 'lowerarm.l' },
  'upperarm.r': { at: [-0.2, 1.45, 0], parent: 'spine.02' },
  'lowerarm.r': { at: [-0.2, 1.15, 0], parent: 'upperarm.r' },
  'hand.r': { at: [-0.2, 0.9, 0], parent: 'lowerarm.r' },
  'thigh.l': { at: [0.1, 1, 0], parent: 'pelvis' },
  'calf.l': { at: [0.1, 0.5, 0], parent: 'thigh.l', turn: [0, 1, 0] },
  'foot.l': { at: [0.1, 0, 0], parent: 'calf.l' },
}

/** The Model's humanoid at `size` times the library's height: arms open, legs split elsewhere, and frames of its own. */
export function openArmed(size: number): TestSkeleton {
  const at = (x: number, y: number, z = 0): Triple => [x * size, y * size, z * size]
  return {
    Hips: { at: at(0, 1), turn: [0, 0.5, 0] },
    Spine: { at: at(0, 1.15), parent: 'Hips' },
    Chest: { at: at(0, 1.4), parent: 'Spine' },
    LeftArm: { at: at(0.25, 1.4), parent: 'Chest', turn: [0.3, 0, -Math.PI / 2] },
    LeftForeArm: { at: at(0.6, 1.4), parent: 'LeftArm', turn: [0, 0.7, -Math.PI / 2] },
    LeftHand: { at: at(0.8, 1.4), parent: 'LeftForeArm' },
    RightArm: { at: at(-0.25, 1.4), parent: 'Chest', turn: [0, 0, Math.PI / 2] },
    RightForeArm: { at: at(-0.6, 1.4), parent: 'RightArm', turn: [0, 0, Math.PI / 2] },
    RightHand: { at: at(-0.8, 1.4), parent: 'RightForeArm' },
    LeftUpLeg: { at: at(0.12, 1), parent: 'Hips', turn: [Math.PI, 0, 0] },
    LeftLeg: { at: at(0.12, 0.45), parent: 'LeftUpLeg', turn: [Math.PI, 0, 0] },
    LeftFoot: { at: at(0.12, 0), parent: 'LeftLeg' },
  }
}

/** The library's bones as `openArmed` calls them. */
export const TO_OPEN_ARMED: BoneMap = {
  hips: 'Hips',
  bones: {
    pelvis: 'Hips',
    'spine.01': 'Spine',
    'spine.02': 'Chest',
    'upperarm.l': 'LeftArm',
    'lowerarm.l': 'LeftForeArm',
    'hand.l': 'LeftHand',
    'upperarm.r': 'RightArm',
    'lowerarm.r': 'RightForeArm',
    'hand.r': 'RightHand',
    'thigh.l': 'LeftUpLeg',
    'calf.l': 'LeftLeg',
    'foot.l': 'LeftFoot',
  },
}

/** The limbs of the two, each from its bone to the next: the library's, then the Model's. */
export const LIMBS = [
  ['upperarm.l', 'lowerarm.l', 'LeftArm', 'LeftForeArm'],
  ['lowerarm.l', 'hand.l', 'LeftForeArm', 'LeftHand'],
  ['upperarm.r', 'lowerarm.r', 'RightArm', 'RightForeArm'],
  ['lowerarm.r', 'hand.r', 'RightForeArm', 'RightHand'],
  ['thigh.l', 'calf.l', 'LeftUpLeg', 'LeftLeg'],
  ['calf.l', 'foot.l', 'LeftLeg', 'LeftFoot'],
] as const

/** `skeleton` over a `root` bone on the ground, turned by `turn`. */
export function withRoot(skeleton: TestSkeleton, turn: Triple = [0, 0, 0]): TestSkeleton {
  return { root: { at: [0, 0, 0], turn }, ...Object.fromEntries(Object.entries(skeleton).map(([name, bone]) => [name, { parent: 'root', ...bone }])) }
}

const UNTURNED: Triple = [0, 0, 0]

/** What a glTF loader would give for `skeleton`: a scene of an armature node and its bones, under a skinned mesh or, with `skin: false`, as plain nodes. */
export function sceneOf(skeleton: TestSkeleton, { armature = new THREE.Object3D(), skin = true } = {}): THREE.Group {
  const scene = new THREE.Group()
  scene.add(armature)
  const nodes = new Map<string, THREE.Object3D>()
  for (const [name, { at, parent, turn = UNTURNED }] of Object.entries(skeleton)) {
    const node = skin ? new THREE.Bone() : new THREE.Object3D()
    node.name = gltfNodeName(name)
    node.position.set(...at)
    node.rotation.set(...turn)
    const above = parent === undefined ? armature : defined(nodes.get(parent), `the bone ${parent}`)
    // Keeps where it is in the world; its length takes the armature's scale, as an exported bone's does.
    above.attach(node)
    node.scale.setScalar(1)
    nodes.set(name, node)
  }
  scene.updateMatrixWorld(true)
  const bones = [...nodes.values()].filter((node) => node instanceof THREE.Bone)
  if (bones.length > 0) {
    const mesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
    scene.add(mesh)
    mesh.bind(new THREE.Skeleton(bones))
  }
  return scene
}

/** An armature as Blender exports one: z up and in centimetres. */
export function blenderArmature(): THREE.Object3D {
  const armature = new THREE.Object3D()
  armature.name = 'Armature'
  armature.rotation.x = -Math.PI / 2
  armature.scale.setScalar(0.01)
  return armature
}

/** The node a glb calls `name`. */
export function nodeOf(scene: THREE.Object3D, name: string): THREE.Object3D {
  return defined(scene.getObjectByName(gltfNodeName(name)), `the node ${name}`)
}

/** One key: a time, and Euler angles or a place. */
type Key = readonly [time: number, value: Triple]

/** A track that turns `name` in the world from its rest, over whatever its parents do. */
export function turnTrack(scene: THREE.Object3D, name: string, keys: readonly Key[]): THREE.KeyframeTrack {
  const node = nodeOf(scene, name)
  const rest = node.getWorldQuaternion(new THREE.Quaternion())
  const intoParent = defined(node.parent).getWorldQuaternion(new THREE.Quaternion()).invert()
  const values = keys.flatMap(([, turn]) => intoParent.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn))).multiply(rest).toArray())
  return new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, keys.map(([time]) => time), values)
}

/** A track that puts `name` at places in the world, its parents at rest. */
export function placeTrack(scene: THREE.Object3D, name: string, keys: readonly Key[]): THREE.KeyframeTrack {
  const node = nodeOf(scene, name)
  const values = keys.flatMap(([, place]) => defined(node.parent).worldToLocal(new THREE.Vector3(...place)).toArray())
  return new THREE.VectorKeyframeTrack(`${node.name}.position`, keys.map(([time]) => time), values)
}

/** Poses `scene` as `clip` does at `time`. */
export function poseAt(scene: THREE.Object3D, clip: THREE.AnimationClip, time: number): void {
  const mixer = new THREE.AnimationMixer(scene)
  const action = mixer.clipAction(clip).play()
  action.time = time
  mixer.update(0)
  scene.updateMatrixWorld(true)
}

/** Where `name` is in the world. */
export function placeOf(scene: THREE.Object3D, name: string): THREE.Vector3 {
  return nodeOf(scene, name).getWorldPosition(new THREE.Vector3())
}

/** The angle, in radians, between a limb of one scene and a limb of another. */
export function angleBetween([a, from, to]: readonly [THREE.Object3D, string, string], [b, start, end]: readonly [THREE.Object3D, string, string]): number {
  return placeOf(a, to).sub(placeOf(a, from)).angleTo(placeOf(b, end).sub(placeOf(b, start)))
}
