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

/** Sum in each carrier joint's parent space; different carriers may have different axes. */
export type RootTravel = Map<THREE.Bone, PlanarTravel>

/** The travel of a step in which root motion moved nothing: shared, never written. */
const NO_TRAVEL: Readonly<PlanarTravel> = Object.freeze({ x: 0, z: 0 })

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
    private readonly carrier: THREE.Bone,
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

  addTravel(weight: number, into: RootTravel, { x, z }: PlanarTravel): void {
    if (x === 0 && z === 0) return
    const sum = into.get(this.carrier)
    if (sum) {
      sum.x += weight * x
      sum.z += weight * z
    } else {
      into.set(this.carrier, { x: weight * x, z: weight * z })
    }
  }
}

/** What building an Animator's root motion reads from it. */
export interface RootMotionSource {
  /** The Model's clone of the file, where the skeleton is. */
  readonly model: THREE.Object3D
  /** The file's clips. */
  readonly animations: readonly THREE.AnimationClip[]
  /** Converted clips whose bone map can hold planar travel above the hips. */
  readonly mappedHips?: ReadonlyMap<string, string>
  /** The Animator's per-clip overrides and authored bone selection. */
  readonly clips: Readonly<Record<string, AnimatorClipOverride>>
  readonly rootBone: unknown
  readonly layers?: Readonly<Record<string, unknown>>
  readonly warn: Warn
}

/** What building root motion gives the Animator: the clips to play and each root-motion clip's root track. */
export interface RootMotionBuild {
  /** The file's clips as the mixer plays them: each root-motion clip is a copy whose root holds still on x and z. */
  readonly animations: readonly THREE.AnimationClip[]
  /** The root track of each root-motion clip, by clip name; empty when none has root motion. */
  readonly tracks: ReadonlyMap<string, RootTrack>
  /** What layers played before named bones and rest-pose anchoring, without travel. */
  readonly layerAnimations: readonly THREE.AnimationClip[]
  /** The effective bone, even when no clip moves it. */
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
  const first = skinned[0]?.skeleton.bones[0]
  return first ? skeletonTop(first) : null
}

function skeletonTop(bone: THREE.Bone): THREE.Bone {
  let top = bone
  while (top.parent && isBone(top.parent)) top = top.parent
  return top
}

/** The original name GLTFLoader keeps alongside its unique track binding name. */
export function rootBoneName(bone: THREE.Bone): string {
  const name: unknown = bone.userData.name
  return typeof name === 'string' ? name : bone.name
}

type Warn = (key: string, message: string) => void

function isBone(node: THREE.Object3D): node is THREE.Bone {
  return node instanceof THREE.Bone
}

function selectedBone({ model, rootBone: selection, warn }: RootMotionSource, automatic: THREE.Bone | null): THREE.Bone | null {
  if (selection === undefined || selection === '') return automatic
  if (typeof selection !== 'string') {
    warn('root:bone-type', 'Animator.rootBone must be a string; root motion is disabled')
    return null
  }
  let found: THREE.Bone | null = null
  model.traverse((node) => {
    if (!found && isBone(node) && rootBoneName(node) === selection) found = node
  })
  if (!found) warn(`root:bone:${selection}`, `Animator.rootBone "${selection}" is not a joint of the Model; root motion is disabled`)
  return found
}

/** The track that moves `bone`, if the clip has one. */
function positionTrackOf(clip: THREE.AnimationClip, bone: THREE.Bone): THREE.KeyframeTrack | undefined {
  return clip.tracks.find((track) => {
    const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name)
    return propertyName === 'position' && (nodeName === bone.name || nodeName === bone.uuid)
  })
}

/**
 * Holds x and z at rest for the base or at the first key for a layer, keeping
 * height animated. A glTF cubic spline keeps an in-tangent, the value and an
 * out-tangent per key (GLTFLoader's layout); its planar tangents go to 0.
 */
function heldOnPlane(track: THREE.KeyframeTrack, rest?: Readonly<PlanarTravel>): THREE.KeyframeTrack {
  const held = track.clone()
  const size = held.getValueSize()
  const cubic = size === 9
  const at = cubic ? 3 : 0
  const { values } = held
  const { x, z } = rest ?? { x: values[at] ?? 0, z: values[at + 2] ?? 0 }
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
function wantsRootMotion(name: string, override: AnimatorClipOverride | undefined, warn: Warn): boolean {
  const value: unknown = override?.rootMotion
  if (value === undefined || value === false) return false
  if (value === true) return true
  warn(`root:${name}`, `clips.${name}.rootMotion must be true or false; the clip plays in place`)
  return false
}

/** Bone-map conversion puts the hips' ground travel on the top joint when it differs from the hips. */
function mappedTravelOf(clip: THREE.AnimationClip, bone: THREE.Bone, hips: string | undefined): { bone: THREE.Bone; track: THREE.KeyframeTrack } | undefined {
  if (hips !== bone.name) return undefined
  const top = skeletonTop(bone)
  const track = top !== bone ? positionTrackOf(clip, top) : undefined
  return track && { bone: top, track }
}

/** Prepares base clips and blends over the rest pose, keeping the original tracks for travel. */
export function buildRootMotion(source: RootMotionSource): RootMotionBuild {
  const { model, animations, clips, rootBone, layers, warn } = source
  const automatic = rootBoneOf(model)
  const bone = selectedBone(source, automatic)
  const wanted = new Set(animations.filter((clip) => wantsRootMotion(clip.name, clips[clip.name], warn)))
  const tracks = new Map<string, RootTrack>()
  const played = animations.map((clip) => {
    if (!wanted.has(clip)) return clip
    if (!bone) {
      if (rootBone === undefined || rootBone === '') warn(`root:${clip.name}`, `clip "${clip.name}" has rootMotion but the file has no skeleton; it plays in place`)
      return clip
    }
    const track = positionTrackOf(clip, bone)
    if (!track) {
      warn(`root:${clip.name}`, `clip "${clip.name}" has rootMotion but never moves the root bone "${rootBoneName(bone)}"; it plays in place`)
      return clip
    }
    const mapped = mappedTravelOf(clip, bone, source.mappedHips?.get(clip.name))
    const held = withTrack(clip, track, heldOnPlane(track, bone.position))
    if (!mapped) {
      tracks.set(clip.name, new RootTrack(track, clip.duration, bone))
      return held
    }
    tracks.set(clip.name, new RootTrack(mapped.track, clip.duration, mapped.bone))
    return withTrack(held, mapped.track, heldOnPlane(mapped.track, mapped.bone.position))
  })
  const layerAnimations = automatic && Object.keys(layers ?? {}).length > 0 ? animations.map((clip) => {
    const track = wanted.has(clip) ? positionTrackOf(clip, automatic) : undefined
    return track ? withTrack(clip, track, heldOnPlane(track)) : clip
  }) : animations
  return { animations: played, layerAnimations, tracks, bone }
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

/** A body-backed entity waits for the pre-physics pass before turning its root travel. */
function rootMotionUsesBody(entity: Entity): boolean {
  return entity.has(RigidBody) || entity.has(Collider)
}

/**
 * Moves the entity by a step's root travel (ADR 0046): a kinematic body
 * through the character controller (`RigidBody.displace`, so walls, steps
 * and slopes apply), an entity with no body directly. Any other body (a
 * dynamic one, a fixed Collider) stays where its body puts it and warns once.
 */
function moveByRootMotion(entity: Entity, travel: Readonly<PlanarTravel>, warn: Warn): void {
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

/** The effective joint and the last step's travel, in bone space until applied to the entity. */
export class AnimatorTravel {
  private bone: THREE.Bone | null = null
  private travel: Readonly<PlanarTravel> = NO_TRAVEL
  private pending: ReadonlyMap<THREE.Bone, PlanarTravel> | undefined
  canTravel = false

  constructor(private readonly warn: Warn) {}

  follow(build: RootMotionBuild | null): void {
    this.bone = build?.bone ?? null
    this.canTravel = (build?.tracks.size ?? 0) > 0
    this.travel = NO_TRAVEL
    this.pending = undefined
  }

  sample(entity: Entity, local: RootTravel | undefined): void {
    this.travel = NO_TRAVEL
    this.pending = undefined
    if (!local?.size) return
    if (rootMotionUsesBody(entity)) this.pending = local
    // Keep direct movement visible to later components that may clamp the position.
    else this.apply(entity, local)
  }

  applyBody(entity: Entity): void {
    const local = this.pending
    if (!local) return
    this.pending = undefined
    this.apply(entity, local)
  }

  inspect(): { rootBone: string | null; rootMotion: PlanarTravel } {
    return {
      rootBone: this.bone ? rootBoneName(this.bone) : null,
      rootMotion: { ...this.travel },
    }
  }

  private apply(entity: Entity, local: ReadonlyMap<THREE.Bone, PlanarTravel>): void {
    const sum = { x: 0, z: 0 }
    for (const [carrier, delta] of local) {
      const { x, z } = travelOfEntity(carrier, entity.node, delta)
      sum.x += x
      sum.z += z
    }
    this.travel = sum
    moveByRootMotion(entity, sum, this.warn)
  }
}
