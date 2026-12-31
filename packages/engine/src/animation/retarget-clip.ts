// Clips made for another skeleton, turned into clips of the Model's (issue
// #449, ADR 0029). A converted clip is an ordinary clip of the Model: fades,
// blends, states and root motion play it like any other. It poses a copy of the
// file's skeleton at each sampled time and records the Model's posed like it,
// instead of calling three's SkeletonUtils.retargetClip, which the ADR explains.
import * as THREE from 'three/webgpu'
import { boneMapPairs, pairBones, type BoneMapPairs } from '../assets/glb-document.js'

/** The longest time between two samples, in seconds: every key of the clip is one, and a longer gap between keys gets more. */
const SAMPLE_GAP = 1 / 30
/** The most samples a clip gets besides its keys, ten minutes of them: a longer clip spreads them out, whatever times its file gives. */
const MAX_SAMPLES = 18_000
/** How far from the line of a limb a bone may lie, over the limb's length, and still be along it, as a twist bone is. */
const LIMB_WIDTH = 0.2

/** The clips to convert and the two skeletons, each at rest as its glb gives it. Nothing here is changed. */
export interface RetargetSource {
  /** The scene of the Model that will play the clips. */
  readonly model: THREE.Object3D
  /** The scene of the file they come from; it needs no mesh. */
  readonly file: THREE.Object3D
  readonly clips: readonly THREE.AnimationClip[]
  /** A `BoneMap`, unchecked. */
  readonly boneMap: Readonly<Record<string, unknown>>
}

export interface RetargetedClips {
  /** The clips in file order, under their own names; one that moves no bone the Model has is left without tracks. */
  readonly clips: readonly THREE.AnimationClip[]
  /** What of the bone map could not be used, each to follow "its bone map" in a warning. */
  readonly issues: readonly string[]
}

/** Each node of the Model that follows one of the file's, parents first. */
type Pairs = ReadonlyMap<THREE.Object3D, THREE.Object3D>

/** One node of the Model's copy and what the file's gives it; with neither, it keeps its rest. */
interface Joint {
  readonly node: THREE.Object3D
  readonly parent: THREE.Object3D
  /** The file's node it turns with, and the constant turn from that node's frame to its own. */
  readonly turns: { readonly like: THREE.Object3D; readonly offset: THREE.Quaternion } | undefined
  /** Where it rests in the world, and which axes of the hips' travel it takes. */
  readonly moves: { readonly rest: THREE.Vector3; readonly axes: THREE.Vector3 } | undefined
}

/** The movement in space the Model takes: the file's hips' from their rest, scaled by the ratio of the two hips' heights. */
interface HipsTravel {
  readonly like: THREE.Object3D
  readonly rest: THREE.Vector3
  readonly scale: number
}

/** The two copies, ready to pose. */
interface Rig {
  readonly file: THREE.Object3D
  /** Every node of the Model's copy but its root, parents first. */
  readonly joints: readonly Joint[]
  readonly travel: HipsTravel | undefined
  /** The names of the file's nodes whose movement reaches the Model. */
  readonly driving: ReadonlySet<string>
}

const PLACE = new THREE.Vector3()
const SCALE = new THREE.Vector3()
const INTO_PARENT = new THREE.Matrix4()
const EVERY_AXIS = new THREE.Vector3(1, 1, 1)
const GROUND_AXES = new THREE.Vector3(1, 0, 1)

/** How a node is turned in the world, by its last updated matrix. */
function turnOf(node: THREE.Object3D): THREE.Quaternion {
  const turn = new THREE.Quaternion()
  node.matrixWorld.decompose(PLACE, turn, SCALE)
  return turn
}

/** Where a node is in the world, by its last updated matrix. */
function placeOf(node: THREE.Object3D): THREE.Vector3 {
  return new THREE.Vector3().setFromMatrixPosition(node.matrixWorld)
}

/** A copy of the nodes under `node` with their names and transforms alone, to pose without touching the cached file. */
function bareCopy(node: THREE.Object3D): THREE.Object3D {
  const copy = node instanceof THREE.Bone ? new THREE.Bone() : new THREE.Object3D()
  copy.name = node.name
  copy.position.copy(node.position)
  copy.quaternion.copy(node.quaternion)
  copy.scale.copy(node.scale)
  for (const child of node.children) copy.add(bareCopy(child))
  return copy
}

/** A bare copy at rest, its world matrices up to date. */
function restingCopy(scene: THREE.Object3D): THREE.Object3D {
  const copy = bareCopy(scene)
  copy.updateMatrixWorld()
  return copy
}

/** The named nodes under `root` that `keep` accepts, by name, parents first. */
function nodesByName(root: THREE.Object3D, keep: (node: THREE.Object3D) => boolean = () => true): ReadonlyMap<string, THREE.Object3D> {
  const nodes = new Map<string, THREE.Object3D>()
  root.traverse((node) => {
    if (node.name !== '' && !nodes.has(node.name) && keep(node)) nodes.set(node.name, node)
  })
  return nodes
}

/** What a Model's bones are, by name: its skeleton's or, for one of rigid pieces, which has none, all its nodes. */
export function modelBones(model: THREE.Object3D): ReadonlyMap<string, THREE.Object3D> {
  const bones = nodesByName(model, (node) => node instanceof THREE.Bone)
  return bones.size > 0 ? bones : nodesByName(model)
}

/** The file's node each of the Model's follows (see `pairBones`). */
function pairNodes(map: BoneMapPairs, model: ReadonlyMap<string, THREE.Object3D>, file: ReadonlyMap<string, THREE.Object3D>): Pairs {
  const pairs = new Map<THREE.Object3D, THREE.Object3D>()
  for (const [name, followed] of pairBones(map, new Set(model.keys()), new Set(file.keys()))) {
    const node = model.get(name)
    const like = file.get(followed)
    if (node && like) pairs.set(node, like)
  }
  return pairs
}

/** The nearest paired bone a bone hangs from. */
function pairedAbove(bone: THREE.Object3D, pairs: Pairs): THREE.Object3D | null {
  let above = bone.parent
  while (above && !pairs.has(above)) above = above.parent
  return above
}

/** `bone` and everything it hangs from. */
function withAncestors(bone: THREE.Object3D | undefined): ReadonlySet<THREE.Object3D> {
  const chain = new Set<THREE.Object3D>()
  for (let node = bone ?? null; node; node = node.parent) chain.add(node)
  return chain
}

/** The direction in the world from one node to another; zero when they are in one place, which turns nothing. */
function directionTo(from: THREE.Object3D, to: THREE.Object3D): THREE.Vector3 {
  return placeOf(to).sub(placeOf(from)).normalize()
}

/**
 * The one of the `next` bones that `bone` leads to: the farthest, when the rest
 * lie on the way to it, as the twist bones of an arm do on the way to its
 * forearm. Undefined when they part ways, as from a chest or a hand.
 */
function tipOf(bone: THREE.Object3D, next: readonly THREE.Object3D[]): THREE.Object3D | undefined {
  const reach = (to: THREE.Object3D): THREE.Vector3 => placeOf(to).sub(placeOf(bone))
  const [tip, ...others] = [...next].sort((a, b) => reach(b).length() - reach(a).length())
  if (!tip) return undefined
  const limb = reach(tip)
  const onTheWay = (other: THREE.Object3D): boolean =>
    reach(other).dot(limb) >= 0 && reach(other).cross(limb).length() <= LIMB_WIDTH * limb.lengthSq()
  return others.every(onTheWay) ? tip : undefined
}

/** The paired bone each paired bone leads to, undefined for one that leads to several. */
function tipsOf(pairs: Pairs): ReadonlyMap<THREE.Object3D, THREE.Object3D | undefined> {
  const next = new Map<THREE.Object3D, THREE.Object3D[]>()
  for (const bone of pairs.keys()) {
    const above = pairedAbove(bone, pairs)
    if (above) next.set(above, [...(next.get(above) ?? []), bone])
  }
  return new Map([...next].map(([bone, bones]) => [bone, tipOf(bone, bones)]))
}

/**
 * The turn in the world that corrects each paired bone's rest: with it, the
 * bone points to the next paired one as the file's does at its own rest, so arms
 * modeled down raise like arms modeled open. A bone with no single next one (a
 * chest, a hand, a head) takes the turn of the one above it. The hips take none,
 * nor does what they hang from: they are not a limb.
 */
function restCorrections(pairs: Pairs, hips: THREE.Object3D | undefined): ReadonlyMap<THREE.Object3D, THREE.Quaternion> {
  const tips = tipsOf(pairs)
  const upright = withAncestors(hips)
  const corrections = new Map<THREE.Object3D, THREE.Quaternion>()
  for (const [bone, like] of pairs) {
    const above = pairedAbove(bone, pairs)
    const turn = (above && corrections.get(above)) ?? new THREE.Quaternion()
    const tip = upright.has(bone) ? undefined : tips.get(bone)
    const likeTip = tip && pairs.get(tip)
    if (!tip || !likeTip) {
      corrections.set(bone, turn)
      continue
    }
    const pointing = directionTo(bone, tip).applyQuaternion(turn)
    corrections.set(bone, new THREE.Quaternion().setFromUnitVectors(pointing, directionTo(like, likeTip)).multiply(turn))
  }
  return corrections
}

/** The top of the skeleton `bone` belongs to: the bone root motion reads (ADR 0046). */
function topBone(bone: THREE.Object3D): THREE.Object3D {
  let top = bone
  while (top.parent instanceof THREE.Bone) top = top.parent
  return top
}

/** What a node takes of the hips' travel. A bone above the hips carries it over the ground, where root motion reads it; the hips are then placed under it. */
function movesOf(node: THREE.Object3D, hips: THREE.Object3D | undefined): Joint['moves'] {
  if (!hips) return undefined
  if (node === hips) return { rest: placeOf(node), axes: EVERY_AXIS }
  return node === topBone(hips) ? { rest: placeOf(node), axes: GROUND_AXES } : undefined
}

/** The ratio of the two hips' heights over the ground both files stand on; 1 when either has none. */
function heightRatio(model: THREE.Vector3, file: THREE.Vector3): number {
  const ratio = model.y / file.y
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 1
}

/** The two copies at rest, joined by `pairs`; without `hips`, nothing moves in space. */
function rigOf(model: THREE.Object3D, file: THREE.Object3D, { pairs, hips }: { pairs: Pairs; hips: THREE.Object3D | undefined }): Rig {
  const corrections = restCorrections(pairs, hips)
  const joints: Joint[] = []
  model.traverse((node) => {
    if (!node.parent) return
    const like = pairs.get(node)
    const correction = corrections.get(node) ?? new THREE.Quaternion()
    const turns = like && { like, offset: turnOf(like).invert().multiply(correction).multiply(turnOf(node)) }
    joints.push({ node, parent: node.parent, turns, moves: movesOf(node, hips) })
  })
  const like = hips && pairs.get(hips)
  const travel = like && { like, rest: placeOf(like), scale: heightRatio(placeOf(hips), placeOf(like)) }
  const driving = new Set([...pairs.values()].flatMap((node) => [...withAncestors(node)]).map((node) => node.name))
  return { file, joints, travel, driving }
}

/** Poses the Model's copy as the file's is posed: each paired bone turned like its own, the hips moved, every other length kept. */
function follow({ joints, travel }: Rig): void {
  const moved = travel ? placeOf(travel.like).sub(travel.rest).multiplyScalar(travel.scale) : new THREE.Vector3()
  for (const { node, parent, turns, moves } of joints) {
    if (turns) node.quaternion.copy(turnOf(parent).invert().multiply(turnOf(turns.like)).multiply(turns.offset))
    if (moves) node.position.copy(moved).multiply(moves.axes).add(moves.rest).applyMatrix4(INTO_PARENT.copy(parent.matrixWorld).invert())
    node.updateWorldMatrix(false, false)
  }
}

/** The times a clip is read at: every key of its tracks, and between two far apart as many more as SAMPLE_GAP asks, up to MAX_SAMPLES. */
function sampleTimes(tracks: readonly THREE.KeyframeTrack[]): number[] {
  const keys = [...new Set(tracks.flatMap((track) => [...track.times]))].sort((a, b) => a - b)
  const longest = Math.max(SAMPLE_GAP, ((keys.at(-1) ?? 0) - (keys[0] ?? 0)) / MAX_SAMPLES)
  return keys.flatMap((time, index) => {
    const gap = (keys[index + 1] ?? time) - time
    // Keys at 30 per second sit a float32 hair over the gap: they need no sample between them.
    const steps = Math.max(1, Math.ceil(gap / longest - 1e-3))
    return Array.from({ length: steps }, (_, step) => time + (gap * step) / steps)
  })
}

/** The name of the node a track moves. */
function movedNode(track: THREE.KeyframeTrack): string {
  return THREE.PropertyBinding.parseTrackName(track.name).nodeName
}

function retargetClip(clip: THREE.AnimationClip, rig: Rig): THREE.AnimationClip {
  const played = clip.tracks.filter((track) => rig.driving.has(movedNode(track)))
  if (played.length === 0) return new THREE.AnimationClip(clip.name, clip.duration, [], clip.blendMode)
  const times = sampleTimes(played)
  const takes = rig.joints.filter(({ turns, moves }) => turns ?? moves).map((joint) => ({ joint, turned: [] as number[], placed: [] as number[] }))
  const mixer = new THREE.AnimationMixer(rig.file)
  const action = mixer.clipAction(new THREE.AnimationClip(clip.name, clip.duration, played)).play()
  for (const time of times) {
    action.time = time
    mixer.update(0)
    rig.file.updateMatrixWorld()
    follow(rig)
    for (const { joint, turned, placed } of takes) {
      joint.node.quaternion.toArray(turned, turned.length)
      joint.node.position.toArray(placed, placed.length)
    }
  }
  // Puts the file's copy back at rest for the next clip.
  action.stop()
  const tracks = takes.flatMap(({ joint: { node, turns, moves }, turned, placed }) => [
    ...(turns ? [new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, times, turned)] : []),
    ...(moves ? [new THREE.VectorKeyframeTrack(`${node.name}.position`, times, placed)] : []),
  ])
  return new THREE.AnimationClip(clip.name, clip.duration, tracks, clip.blendMode)
}

/**
 * The clip's turns, each as it was, on the node of the Model that follows its
 * own: for a Model of rigid pieces, which has no skeleton to correct. Its pieces
 * keep their places and sizes, since the file's are in its own units.
 */
function renamedClip(clip: THREE.AnimationClip, pairs: Pairs): THREE.AnimationClip {
  const names = new Map([...pairs].map(([node, like]) => [like.name, node.name]))
  const tracks = clip.tracks.flatMap((track) => {
    const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name)
    const to = names.get(nodeName)
    if (to === undefined || propertyName !== 'quaternion') return []
    const copy = track.clone()
    copy.name = `${to}.quaternion`
    return [copy]
  })
  return new THREE.AnimationClip(clip.name, clip.duration, tracks, clip.blendMode)
}

/** Why the map's hips cannot move the Model, or undefined when they can. */
function hipsIssue(name: string, bone: THREE.Object3D | undefined, pairs: Pairs): string | undefined {
  if (bone && pairs.has(bone)) return undefined
  const why = bone ? `pairs no bone of the file with its hips "${name}"` : `names the hips "${name}", which is not a bone of the Model`
  return `${name === '' ? 'has no hips' : why}; its clips turn the bones and do not move them in space`
}

/**
 * The clips of a file made for another skeleton, as clips of the Model's: each
 * paired bone points where the clip means it to, whatever the two rests and
 * sizes, and only the hips move in space, the travel of a root bone above them
 * included. A bone with no pair is left out. The scale of the bones, and tracks
 * on nodes that are not bones, are lost. A Model of rigid pieces, with no bones,
 * takes the turns alone, not corrected.
 */
export function retargetClips({ model, file, clips, boneMap }: RetargetSource): RetargetedClips {
  const map = boneMapPairs(boneMap)
  const target = restingCopy(model)
  const source = restingCopy(file)
  const bones = nodesByName(target, (node) => node instanceof THREE.Bone)
  const issues = map.bones.filter((pair) => pair.model === '').map((pair) => `pairs "${pair.file}" with something that is not a bone's name; that pair is ignored`)
  if (bones.size === 0) {
    const pieces = pairNodes(map, nodesByName(target), nodesByName(source))
    return { clips: clips.map((clip) => renamedClip(clip, pieces)), issues }
  }
  const pairs = pairNodes(map, bones, nodesByName(source))
  const hips = bones.get(map.hips)
  const issue = hipsIssue(map.hips, hips, pairs)
  const rig = rigOf(target, source, { pairs, hips: issue === undefined ? hips : undefined })
  return { clips: clips.map((clip) => retargetClip(clip, rig)), issues: issue === undefined ? issues : [...issues, issue] }
}
