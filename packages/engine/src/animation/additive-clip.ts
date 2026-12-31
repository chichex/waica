// What a clip adds to whatever pose is below it (issue #465, ADR 0073): each of
// its keys measured from a reference pose, for three's mixer to add. three's
// `makeClipAdditive` does the subtraction; around it, the clip it is given
// stays as it was, a track that the reference lacks is measured from its own
// first key, and the tangents of a glTF spline turn with its keys.
import * as THREE from 'three/webgpu'

/** The numbers of one key of a glTF spline of rotations, as GLTFLoader lays them out: an in-tangent, the rotation and an out-tangent, four each. */
const SPLINE_KEY = 12
const SPLINE_ROTATION = 4
const SPLINE_TANGENTS = [0, 8]

const isRotationSpline = (track: THREE.KeyframeTrack): boolean => track.ValueTypeName === 'quaternion' && track.getValueSize() === SPLINE_KEY

/** Each track measured from another, made once: characters that share a file share its tracks, and then these too. */
const measured = new WeakMap<THREE.KeyframeTrack, WeakMap<THREE.KeyframeTrack, THREE.KeyframeTrack>>()

/** Turns a spline's tangents as three turned its keys, by the inverse of the reference's first rotation: a turned spline is the spline of what was turned. */
function turnTangents({ values }: THREE.KeyframeTrack, reference: THREE.KeyframeTrack): void {
  const back = new THREE.Quaternion().fromArray(reference.values, isRotationSpline(reference) ? SPLINE_ROTATION : 0).normalize().conjugate()
  const tangent = new THREE.Quaternion()
  for (let key = 0; key < values.length; key += SPLINE_KEY) {
    for (const at of SPLINE_TANGENTS) tangent.fromArray(values, key + at).premultiply(back).toArray(values, key + at)
  }
}

/** A copy of `track` with every key measured from the first one of `reference`, which moves the same property. */
function measuredFrom(track: THREE.KeyframeTrack, reference: THREE.KeyframeTrack): THREE.KeyframeTrack {
  const known = measured.get(track)?.get(reference)
  if (known) return known
  const difference = track.clone()
  const alone = (of: THREE.KeyframeTrack): THREE.AnimationClip => new THREE.AnimationClip('', 0, [of])
  THREE.AnimationUtils.makeClipAdditive(alone(difference), 0, alone(reference))
  if (isRotationSpline(difference)) turnTangents(difference, reference)
  const byReference = measured.get(track) ?? new WeakMap<THREE.KeyframeTrack, THREE.KeyframeTrack>()
  measured.set(track, byReference.set(reference, difference))
  return difference
}

/**
 * `clip` as what it adds: its difference from the first frame of `reference`
 * or, without one and for what that one does not move, from its own. Neither
 * clip is changed.
 */
export function additiveClip(clip: THREE.AnimationClip, reference?: THREE.AnimationClip): THREE.AnimationClip {
  const pose = new Map((reference?.tracks ?? []).map((track) => [track.name, track]))
  const tracks = clip.tracks.map((track) => measuredFrom(track, pose.get(track.name) ?? track))
  return new THREE.AnimationClip(clip.name, clip.duration, tracks, THREE.AdditiveAnimationBlendMode)
}
