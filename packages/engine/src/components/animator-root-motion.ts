import * as THREE from 'three/webgpu'
import type { Entity } from '../entity.js'
import type { AnimatorClipOverride } from './animator-sources.js'
import { RootFrame } from './animator-root-frame.js'
import { RootTrack, type PlanarTravel, type RootPositionTrack, type RootTravel } from './animator-root-track.js'
import { Collider } from './collider.js'
import { RigidBody } from './rigid-body.js'

const NO_TRAVEL: Readonly<PlanarTravel> = Object.freeze({ x: 0, z: 0 })
const UP = new THREE.Vector3(0, 1, 0)

/** What building an Animator's root motion reads from it. */
export interface RootMotionSource {
  /** The Model's clone of the file, where the skeleton is. */
  readonly model: THREE.Object3D
  readonly entity: THREE.Object3D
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
  /** The base clips as the mixer plays them, without extracted travel or twist. */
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

/**
 * The joints of `model` that `names` has, by their original glTF name: the first
 * of each name, in tree order, so a parent comes before what hangs from it.
 */
export function jointsNamed(model: THREE.Object3D, names: { has: (name: string) => boolean }): ReadonlyMap<string, THREE.Bone> {
  const found = new Map<string, THREE.Bone>()
  model.traverse((node) => {
    if (!isBone(node)) return
    const name = rootBoneName(node)
    if (names.has(name) && !found.has(name)) found.set(name, node)
  })
  return found
}

function selectedBone({ model, rootBone: selection, warn }: RootMotionSource, automatic: THREE.Bone | null): THREE.Bone | null {
  if (selection === undefined || selection === '') return automatic
  if (typeof selection !== 'string') {
    warn('root:bone-type', 'Animator.rootBone must be a string; root motion is disabled')
    return null
  }
  const found = jointsNamed(model, new Set([selection])).get(selection) ?? null
  if (!found) warn(`root:bone:${selection}`, `Animator.rootBone "${selection}" is not a joint of the Model; root motion is disabled`)
  return found
}

/** The selected joint's position or quaternion track, if the clip has one. */
function jointTrack(clip: THREE.AnimationClip, bone: THREE.Bone, property: 'position' | 'quaternion'): THREE.KeyframeTrack | undefined {
  return clip.tracks.find((track) => {
    const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name)
    return propertyName === property && (nodeName === bone.name || nodeName === bone.uuid)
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

const ROOT_OPTIONS = ['rootMotion', 'rootTurn', 'inPlace'] as const

type RootOption = typeof ROOT_OPTIONS[number]

/** Only a literal true enables extraction, including when a scene bypasses validate_project. */
function wantsRootOption(clip: string, field: RootOption, { clips, warn }: RootMotionSource): boolean {
  const value: unknown = clips[clip]?.[field]
  if (value === undefined || value === false) return false
  if (value === true) return true
  warn(`${field}:${clip}`, `clips.${clip}.${field} must be true or false; ignored`)
  return false
}

/** The options a clip asks for. rootMotion already holds the root, and gives its travel to the entity: inPlace beside it is ignored. */
function wantedOptions(clip: string, source: RootMotionSource): ReadonlySet<RootOption> {
  const wanted = new Set(ROOT_OPTIONS.filter((field) => wantsRootOption(clip, field, source)))
  if (wanted.has('rootMotion') && wanted.delete('inPlace')) {
    source.warn(`inPlace:${clip}`, `clips.${clip}.inPlace is ignored with rootMotion, which moves the entity by the clip's travel`)
  }
  return wanted
}

/** Bone-map conversion puts the hips' ground travel on the top joint when it differs from the hips. */
function mappedTravelOf(clip: THREE.AnimationClip, bone: THREE.Bone, hips: string | undefined): { bone: THREE.Bone; track: THREE.KeyframeTrack } | undefined {
  if (hips !== bone.name) return undefined
  const top = skeletonTop(bone)
  const track = top !== bone ? jointTrack(clip, top, 'position') : undefined
  return track && { bone: top, track }
}

interface RootSelection {
  readonly bone: THREE.Bone
  readonly frame: RootFrame
  readonly source: RootMotionSource
}

function holdTravel(clip: THREE.AnimationClip, { track, frame, bone }: RootPositionTrack): THREE.AnimationClip {
  const held = frame.upright ? heldOnPlane(track, bone.position) : frame.holdPosition(track, bone.position)
  return withTrack(clip, track, held)
}

function holdTurnOnClip(
  clip: THREE.AnimationClip,
  { bone, frame }: RootSelection,
  { rotation, keepPosition }: { rotation: THREE.KeyframeTrack; keepPosition: boolean },
): THREE.AnimationClip {
  let played = withTrack(clip, rotation, frame.holdTurn(rotation))
  const kept = keepPosition ? jointTrack(clip, bone, 'position') : undefined
  if (kept) played = withTrack(played, kept, frame.holdTurnPosition(kept, rotation, bone.position))
  return played
}

/** `clip` with its root held on x and z, and the track that carried its travel there; as it is without one. */
function holdPlanar(clip: THREE.AnimationClip, selected: RootSelection, field: RootOption | undefined) {
  const { bone, frame, source } = selected
  const position = field && requestedTrack(clip, selected, field)
  if (!position) return { still: clip, travel: undefined }
  let travel: RootPositionTrack = { track: position, frame, bone }
  let still = holdTravel(clip, travel)
  const mapped = mappedTravelOf(clip, bone, source.mappedHips?.get(clip.name))
  if (mapped) {
    travel = { ...mapped, frame: new RootFrame(mapped.bone, source.entity) }
    still = holdTravel(still, travel)
  }
  return { still, travel }
}

function prepareClip(clip: THREE.AnimationClip, selected: RootSelection, wanted: ReadonlySet<RootOption>) {
  const holding = (['rootMotion', 'inPlace'] as const).find((field) => wanted.has(field))
  const { still, travel } = holdPlanar(clip, selected, holding)
  const rotation = wanted.has('rootTurn') ? requestedTrack(clip, selected, 'rootTurn') : undefined
  const played = rotation ? holdTurnOnClip(still, selected, { rotation, keepPosition: !travel }) : still
  // inPlace holds the root as rootMotion does, and hands its travel to nobody.
  const moved = holding === 'rootMotion' ? travel : undefined
  const root = moved || rotation ? new RootTrack(clip.duration, moved, rotation && { track: rotation, frame: selected.frame }) : undefined
  return { played, root }
}

function requestedTrack(clip: THREE.AnimationClip, { bone, source }: RootSelection, field: RootOption): THREE.KeyframeTrack | undefined {
  const track = jointTrack(clip, bone, field === 'rootTurn' ? 'quaternion' : 'position')
  const motion = field === 'rootTurn' ? 'turns' : 'moves'
  if (!track) source.warn(`${field}:${clip.name}`, `clip "${clip.name}" has ${field} but never ${motion} the root bone "${rootBoneName(bone)}"; ${field} is ignored`)
  return track
}

/**
 * The clips as layers play them: each of `held` with its root still on x and z
 * at its first key, as the entity sees them, so in the joint's parent while
 * that one is upright and through it when it is turned.
 */
function heldOnLayers(
  animations: readonly THREE.AnimationClip[],
  held: ReadonlySet<THREE.AnimationClip>,
  { bone, entity }: { bone: THREE.Bone; entity: THREE.Object3D },
): readonly THREE.AnimationClip[] {
  const frame = new RootFrame(bone, entity)
  return animations.map((clip) => {
    const track = held.has(clip) ? jointTrack(clip, bone, 'position') : undefined
    return track ? withTrack(clip, track, frame.upright ? heldOnPlane(track) : frame.holdKeys(track)) : clip
  })
}

/** Prepares base clips and blends over the rest pose, keeping the original tracks for extraction. */
export function buildRootMotion(source: RootMotionSource): RootMotionBuild {
  const { model, animations, rootBone, layers, warn } = source
  const automatic = rootBoneOf(model)
  const bone = selectedBone(source, automatic)
  let frame: RootFrame | undefined
  const layerTravel = new Set<THREE.AnimationClip>()
  const tracks = new Map<string, RootTrack>()
  const played = animations.map((clip) => {
    const wanted = wantedOptions(clip.name, source)
    if (wanted.has('rootMotion') || wanted.has('inPlace')) layerTravel.add(clip)
    if (!wanted.size) return clip
    if (!bone) {
      if (rootBone === undefined || rootBone === '') {
        for (const field of wanted) warn(`${field}:${clip.name}`, `clip "${clip.name}" has ${field} but the file has no skeleton; ignored`)
      }
      return clip
    }
    frame ??= new RootFrame(bone, source.entity)
    const { played, root } = prepareClip(clip, { bone, frame, source }, wanted)
    // The last Model clip of this name wins, including when it has no root track.
    if (root) tracks.set(clip.name, root)
    else tracks.delete(clip.name)
    return played
  })
  const layered = automatic && Object.keys(layers ?? {}).length > 0
  const layerAnimations = layered ? heldOnLayers(animations, layerTravel, { bone: automatic, entity: source.entity }) : animations
  return { animations: played, layerAnimations, tracks, bone }
}

const SCRATCH = new THREE.Vector3()
const BASIS = new THREE.Matrix3()

/**
 * Planar travel as the entity's parent sees it (world space for a top-level
 * entity). A legacy upright contribution still goes through its joint's live
 * parent matrices; an entity-space contribution already went through the rig.
 * In both cases the entity's transform is composed here, not read from a render.
 */
function travelOfEntity(frame: THREE.Bone | 'entity', entity: THREE.Object3D, travel: Readonly<PlanarTravel>): PlanarTravel {
  const vector = SCRATCH.set(travel.x, 0, travel.z)
  for (let node = frame === 'entity' ? entity : frame.parent; node && node !== entity.parent; node = node.parent) {
    if (node.matrixAutoUpdate) node.updateMatrix()
    vector.applyMatrix3(BASIS.setFromMatrix4(node.matrix))
  }
  return { x: vector.x, z: vector.z }
}

/**
 * A body-backed entity waits for the pre-physics pass before turning its root
 * travel. One with its Collider turned off counts as one with no body (issue
 * #573).
 */
function rootMotionUsesBody(entity: Entity): boolean {
  const collider = entity.get(Collider)
  return collider ? collider.enabled : entity.has(RigidBody)
}

/**
 * Moves the entity by a step's root travel (ADR 0046): a kinematic body
 * through the character controller (`RigidBody.displace`, so walls, steps
 * and slopes apply), an entity with no body directly. Any other body (a
 * dynamic one, a fixed Collider) stays where its body puts it and warns once.
 */
function moveByRootMotion(entity: Entity, travel: Readonly<PlanarTravel>, warn: Warn): void {
  if (travel.x === 0 && travel.z === 0) return
  if (!rootMotionUsesBody(entity)) {
    entity.position.x += travel.x
    entity.position.z += travel.z
    return
  }
  const rigid = entity.get(RigidBody)
  if (rigid?.type === 'kinematic') {
    rigid.displace(travel)
  } else {
    warn('root:body', 'root motion moves a kinematic RigidBody or an entity without a Collider; this one stays where its body puts it')
  }
}

/** Applies extracted motion and records what the last step requested, independent of physics. */
export class AnimatorTravel {
  private bone: THREE.Bone | null = null
  private travel: Readonly<PlanarTravel> = NO_TRAVEL
  private turn = 0
  private pending: RootTravel | undefined
  canMove = false

  constructor(private readonly warn: Warn) {}

  follow(build: RootMotionBuild | null): void {
    this.bone = build?.bone ?? null
    this.canMove = (build?.tracks.size ?? 0) > 0
    this.travel = NO_TRAVEL
    this.turn = 0
    this.pending = undefined
  }

  sample(entity: Entity, local: RootTravel | undefined): void {
    this.travel = NO_TRAVEL
    this.turn = local?.turn ?? 0
    this.pending = undefined
    if (!local || (!local.byFrame.size && local.turn === 0)) return
    if (rootMotionUsesBody(entity)) this.pending = local
    else {
      // Keep direct movement visible to later components that may clamp the position.
      if (local.byFrame.size) this.applyTravel(entity, local.byFrame)
      if (local.turn !== 0) this.pending = { byFrame: new Map(), turn: local.turn }
    }
  }

  /** Body travel uses the facing at the start of the interval, before adding its turn. */
  applyAfterUpdates(entity: Entity): boolean {
    const local = this.pending
    this.pending = undefined
    if (!local) return false
    if (local.byFrame.size) this.applyTravel(entity, local.byFrame)
    if (local.turn === 0) return false
    // Physics writes a dynamic body's pose back while it is awake: a turn that only held while it slept would come and go.
    if (entity.get(RigidBody)?.type === 'dynamic' && rootMotionUsesBody(entity)) {
      this.warn('root:turn-body', 'root turn does not change the facing of a dynamic RigidBody; physics owns its pose')
      return false
    }
    // Compose around world up; an Euler Y component is not necessarily the entity's facing.
    // Like a controller's turn, this changes the entity only, never the Rapier body's rotation.
    entity.node.rotateOnWorldAxis(UP, local.turn)
    return true
  }

  inspect(): { rootBone: string | null; rootMotion: PlanarTravel; rootTurnRadians: number } {
    return {
      rootBone: this.bone ? rootBoneName(this.bone) : null,
      rootMotion: { ...this.travel },
      rootTurnRadians: this.turn,
    }
  }

  private applyTravel(entity: Entity, local: RootTravel['byFrame']): void {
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
