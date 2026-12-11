import * as THREE from 'three/webgpu'
import type { Entity } from '../entity.js'
import type { AnimatorClipOverride } from './animator.js'
import { Collider } from './collider.js'
import { RigidBody } from './rigid-body.js'

/** A travel on a horizontal plane: the root bone's parent's x and z, or the world's. */
export interface PlanarTravel {
  x: number
  z: number
}

/** The travel of a step in which root motion moved nothing: shared, never written. */
export const NO_TRAVEL: Readonly<PlanarTravel> = Object.freeze({ x: 0, z: 0 })

/**
 * Where one root-motion clip's root bone is over the clip's time (issue #207,
 * ADR 0046): its position track, read on x and z. three keeps a track's
 * interpolant factory off its public types, so a one-track mixer over a probe
 * named like the bone evaluates the track exactly as the Animator's mixer
 * does, glTF cubic splines included.
 */
export class RootTrack {
  private readonly probe = new THREE.Object3D()
  private readonly mixer: THREE.AnimationMixer
  private readonly action: THREE.AnimationAction
  /** How far the root travels over one whole loop of the clip. */
  private readonly lap: PlanarTravel
  /** The last time read and the root there: a step's end is the next step's start. */
  private last: { time: number; root: Readonly<PlanarTravel> } | null = null

  constructor(
    track: THREE.KeyframeTrack,
    /** The clip's length in seconds. */
    readonly duration: number,
  ) {
    // The probe answers to the node the track names, so the track binds to it.
    this.probe.name = THREE.PropertyBinding.parseTrackName(track.name).nodeName
    this.mixer = new THREE.AnimationMixer(this.probe)
    this.action = this.mixer.clipAction(new THREE.AnimationClip('root-motion', duration, [track]))
    this.action.play()
    const start = this.at(0)
    const end = this.at(duration)
    this.lap = { x: end.x - start.x, z: end.z - start.z }
  }

  /** The root's x and z at clip time `time`. */
  at(time: number): Readonly<PlanarTravel> {
    if (this.last?.time === time) return this.last.root
    this.action.time = time
    this.mixer.update(0)
    const root = { x: this.probe.position.x, z: this.probe.position.z }
    this.last = { time, root }
    return root
  }

  /** How far the root travels from clip time `from` to `to`, `laps` whole loops later (a looping clip that wrapped). */
  travel(from: number, to: number, laps: number): PlanarTravel {
    const start = this.at(from)
    const end = this.at(to)
    return { x: end.x - start.x + laps * this.lap.x, z: end.z - start.z + laps * this.lap.z }
  }
}

/** What building an Animator's root motion reads from it. */
export interface RootMotionSource {
  /** The Model's clone of the file, where the skeleton is. */
  readonly model: THREE.Object3D
  /** The file's clips. */
  readonly animations: readonly THREE.AnimationClip[]
  /** The Animator's per-clip overrides. */
  readonly clips: Readonly<Record<string, AnimatorClipOverride>>
  readonly warn: (key: string, message: string) => void
}

/** What building root motion gives the Animator: the clips to play and each root-motion clip's root track. */
export interface RootMotionBuild {
  /** The file's clips as the mixer plays them: each root-motion clip is a copy whose root holds still on x and z. */
  readonly animations: readonly THREE.AnimationClip[]
  /** The root track of each root-motion clip, by clip name; empty when none has root motion. */
  readonly tracks: ReadonlyMap<string, RootTrack>
  /** The bone root motion reads; null when no clip has root motion. */
  readonly bone: THREE.Bone | null
}

function isSkinnedMesh(object: THREE.Object3D): object is THREE.SkinnedMesh {
  return object instanceof THREE.SkinnedMesh
}

/**
 * The bone root motion reads (ADR 0046): the top of the first skinned mesh's
 * skeleton, what an exporter calls the armature's root (KayKit's `root`,
 * Mixamo's `Hips`); null for a file without a skeleton.
 */
export function rootBoneOf(root: THREE.Object3D): THREE.Bone | null {
  const skinned: THREE.SkinnedMesh[] = []
  root.traverse((object) => {
    if (isSkinnedMesh(object)) skinned.push(object)
  })
  let bone = skinned[0]?.skeleton.bones[0] ?? null
  while (bone?.parent instanceof THREE.Bone) bone = bone.parent
  return bone
}

/** The track that moves `bone`, if the clip has one. */
function positionTrackOf(clip: THREE.AnimationClip, bone: THREE.Bone): THREE.KeyframeTrack | undefined {
  return clip.tracks.find((track) => {
    const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name)
    return propertyName === 'position' && (nodeName === bone.name || nodeName === bone.uuid)
  })
}

/**
 * A copy of a position track whose x and z hold at its first key, every
 * other value as it was: the root keeps its height (a hop, a crouch) and
 * stays put on the plane, where the entity carries the travel instead. A glTF
 * cubic spline keeps an in-tangent, the value and an out-tangent per key
 * (GLTFLoader's layout); their planar tangents go to 0.
 */
function heldOnPlane(track: THREE.KeyframeTrack): THREE.KeyframeTrack {
  const held = track.clone()
  const size = held.getValueSize()
  const cubic = size === 9
  const at = cubic ? 3 : 0
  const { values } = held
  const x = values[at] ?? 0
  const z = values[at + 2] ?? 0
  for (let base = 0; base < values.length; base += size) {
    values[base + at] = x
    values[base + at + 2] = z
    if (!cubic) continue
    for (const tangent of [0, 2, 6, 8]) values[base + tangent] = 0
  }
  return held
}

/** A copy of `clip` that plays `held` in place of `track`. */
function withTrack(clip: THREE.AnimationClip, track: THREE.KeyframeTrack, held: THREE.KeyframeTrack): THREE.AnimationClip {
  const tracks = clip.tracks.map((each) => (each === track ? held : each))
  return new THREE.AnimationClip(clip.name, clip.duration, tracks, clip.blendMode)
}

/** Whether `clips[name]` asks for root motion; a value other than true or false warns once and counts as false. */
function wantsRootMotion(name: string, override: AnimatorClipOverride | undefined, warn: (key: string, message: string) => void): boolean {
  const value: unknown = override?.rootMotion
  if (value === undefined || value === false) return false
  if (value === true) return true
  warn(`root:${name}`, `clips.${name}.rootMotion must be true or false; the clip plays in place`)
  return false
}

/**
 * Root motion for one build of an Animator (issue #207, ADR 0046): each clip
 * whose override sets `rootMotion: true` plays a copy that holds its root
 * bone still on x and z, and gets the root track the Animator reads its
 * travel from. A file without a skeleton, or a clip that does not move its
 * root bone, plays in place and warns once.
 */
export function buildRootMotion({ model, animations, clips, warn }: RootMotionSource): RootMotionBuild {
  const wanted = animations.filter((clip) => wantsRootMotion(clip.name, clips[clip.name], warn))
  const bone = wanted.length > 0 ? rootBoneOf(model) : null
  if (!bone) {
    for (const clip of wanted) warn(`root:${clip.name}`, `clip "${clip.name}" has rootMotion but the file has no skeleton; it plays in place`)
    return { animations, tracks: new Map(), bone: null }
  }
  const tracks = new Map<string, RootTrack>()
  const played = animations.map((clip) => {
    if (!wanted.includes(clip)) return clip
    const track = positionTrackOf(clip, bone)
    if (!track) {
      warn(`root:${clip.name}`, `clip "${clip.name}" has rootMotion but never moves the root bone "${bone.name}"; it plays in place`)
      return clip
    }
    tracks.set(clip.name, new RootTrack(track, clip.duration))
    return withTrack(clip, track, heldOnPlane(track))
  })
  return { animations: played, tracks, bone: tracks.size > 0 ? bone : null }
}

const SCRATCH = new THREE.Vector3()
const BASIS = new THREE.Matrix3()

/**
 * A travel on the root bone's parent's plane as the entity's parent sees it
 * (the world, for an entity at the top of the scene): turned, scaled and
 * mirrored by every node from the bone's parent up to the entity's own node,
 * the entity's yaw included. Each node's matrix is composed from its
 * position, rotation and scale here, never read from the last render.
 */
export function travelOfEntity(bone: THREE.Bone, entity: THREE.Object3D, travel: Readonly<PlanarTravel>): PlanarTravel {
  const vector = SCRATCH.set(travel.x, 0, travel.z)
  for (let node = bone.parent; node && node !== entity.parent; node = node.parent) {
    if (node.matrixAutoUpdate) node.updateMatrix()
    vector.applyMatrix3(BASIS.setFromMatrix4(node.matrix))
  }
  return { x: vector.x, z: vector.z }
}

/**
 * Moves the entity by a step's root travel (ADR 0046): a kinematic body
 * through the character controller (`RigidBody.displace`, so walls, steps
 * and slopes apply), an entity with no body directly. Any other body (a
 * dynamic one, a fixed Collider) stays where its body puts it and warns once.
 */
export function moveByRootMotion(entity: Entity, travel: Readonly<PlanarTravel>, warn: (key: string, message: string) => void): void {
  if (travel.x === 0 && travel.z === 0) return
  const rigid = entity.get(RigidBody)
  if (rigid?.type === 'kinematic') {
    rigid.displace(travel)
  } else if (!rigid && !entity.get(Collider)) {
    entity.position.x += travel.x
    entity.position.z += travel.z
  } else {
    warn('root:body', 'root motion moves a kinematic RigidBody or an entity without a Collider; this one stays where its body puts it')
  }
}
