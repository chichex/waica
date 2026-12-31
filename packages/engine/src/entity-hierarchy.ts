import * as THREE from 'three/webgpu'
import { gltfNodeName } from './assets/glb-document.js'
import { bonePathSegments, firstBoneMatch, type BoneQuery } from './bone-path.js'
import { childLocalMatrix, childWorldMatrix, swapsChildAxes, type ChildFrame } from './child-frame.js'
import type { Entity } from './entity.js'
import { drawsFlipped } from './entity-mirror.js'
import type { Game } from './game.js'

/**
 * A child's place in its parent's frame (ADR 0050): what a scene declares for
 * it. Writing these moves the child at the next resolution, as writing its
 * world `position` does.
 */
export interface LocalTransform {
  readonly position: THREE.Vector3
  readonly quaternion: THREE.Quaternion
  readonly scale: THREE.Vector3
}

export interface EntityAttachOptions {
  /**
   * A bone (any node) of the parent's Model to hang from, by its glTF name,
   * or by a path when the name repeats (`'Squire/hand.r'`, ADR 0060);
   * absent, the child hangs from the parent entity itself. A bone takes the
   * child along with its position and rotation, not its scale. Until the
   * bone exists (its Model still loading) the child hangs from the parent;
   * with `keep: 'world'` it stays where it stands when the bone appears.
   */
  bone?: string
  /**
   * `'world'` (the default) keeps the entity where it is; `'local'` reads its
   * current position, rotation and scale as its place in the parent's frame,
   * which is what a scene's child declares.
   */
  keep?: 'world' | 'local'
}

interface Pose {
  readonly position: THREE.Vector3
  readonly quaternion: THREE.Quaternion
  readonly scale: THREE.Vector3
}

interface Link {
  readonly parent: Entity
  readonly bone: string | null
  /** The bone read once as a path (ADR 0060): what each placement looks for until it finds it. */
  readonly boneQuery: BoneQuery<THREE.Object3D> | null
  /** The bone's node, found under the parent's node once its Model has loaded. */
  boneNode: THREE.Object3D | null
  /** Attached keeping its world pose to a bone not found yet: it keeps where it stands when the bone appears. */
  keepOnBone: boolean
  readonly local: Pose
  /** The world pose the last placement wrote, to tell a script's write from the engine's own. */
  readonly written: Pose
  /** The parent's frame at that placement, to turn a script's write into a local change. */
  readonly frame: ChildFrame
}

const pose = (): Pose => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: new THREE.Vector3(1, 1, 1) })

const links = new WeakMap<Entity, Link>()
const childLists = new WeakMap<Entity, Entity[]>()
/** Every Game's attached children, in the order they were attached: what a resolution walks. */
const attached = new WeakMap<Game, Set<Entity>>()
const NO_CHILDREN: readonly Entity[] = []
const NO_ATTACHED: ReadonlySet<Entity> = new Set()

const scratch = {
  matrix: new THREE.Matrix4(), other: new THREE.Matrix4(), target: pose(), bone: pose(), scale: new THREE.Vector3(), framed: pose(),
}

export function parentOf(entity: Entity): Entity | null {
  return links.get(entity)?.parent ?? null
}

export function childrenOf(entity: Entity): readonly Entity[] {
  return childLists.get(entity) ?? NO_CHILDREN
}

export function boneOf(entity: Entity): string | null {
  return links.get(entity)?.bone ?? null
}

/** The Game's attached children, each after the ones attached before it. */
export function attachedChildren(game: Game): ReadonlySet<Entity> {
  return attached.get(game) ?? NO_ATTACHED
}

/** The names from the scene root down to the entity: its ancestors' first (ADR 0037's save path). */
export function entityPath(entity: Entity): string[] {
  const path: string[] = []
  for (let at: Entity | null = entity; at; at = parentOf(at)) path.unshift(at.name)
  return path
}

function worldPose(entity: Entity): Pose {
  return { position: entity.position, quaternion: entity.node.quaternion, scale: entity.node.scale }
}

function copyPose(into: Pose, from: Pose): void {
  into.position.copy(from.position)
  into.quaternion.copy(from.quaternion)
  into.scale.copy(from.scale)
}

function samePose(a: Pose, b: Pose): boolean {
  return a.position.equals(b.position) && a.quaternion.equals(b.quaternion) && a.scale.equals(b.scale)
}

function isUnder(node: THREE.Object3D, ancestor: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = node; at; at = at.parent) if (at === ancestor) return true
  return false
}

/** Each object's glTF name as three keeps it, read once: a lookup that fails looks again on every placement. */
const keptNames = new WeakMap<THREE.Object3D, string>()

/**
 * A node's glTF name as three keeps it (ADR 0060): three's loader keeps the
 * file's name in `userData.name`, since its `name` drops dots and suffixes a
 * repeated one (`handr_1`). An object the loader named no node of the file
 * has none (`''`): the Model's `waica:model` group, its handle's root, the
 * glTF scene's group and an object a script adds hold the nodes but are not
 * bones, so a path walks the tree `validate_project` reads.
 */
export function keptGltfName(node: THREE.Object3D): string {
  const known = keptNames.get(node)
  if (known !== undefined) return known
  const name: unknown = node.userData.name
  const kept = typeof name === 'string' ? gltfNodeName(name) : ''
  keptNames.set(node, kept)
  return kept
}

/** A bone read as the query each placement looks for; null for none. */
function boneQueryOf(bone: string | null): BoneQuery<THREE.Object3D> | null {
  return bone === null ? null : { segments: bonePathSegments(bone), keptName: keptGltfName }
}

/** The bone's node under the parent's node, by its name or path (ADR 0060); null without one (yet). */
function boneNode(link: Link): THREE.Object3D | null {
  if (link.boneQuery === null) return null
  const cached = link.boneNode
  if (cached && isUnder(cached, link.parent.node)) return cached
  link.boneNode = firstBoneMatch(link.parent.node.children, link.boneQuery)
  return link.boneNode
}

/**
 * The scale of the frame an entity's children hang in: its own, mirrored
 * along its x axis while its Clip Target draws flipped (ADR 0060), so what it
 * holds turns with it as its sprite does. The result may be scratch.
 */
function frameScale(parent: Entity): THREE.Vector3 {
  const scale = parent.node.scale
  if (!drawsFlipped(parent)) return scale
  return scratch.scale.set(-scale.x, scale.y, scale.z)
}

/**
 * Takes in the frame a child hangs in now: its parent's world pose, or its
 * bone's world position and rotation with the parent's scale (a glTF's own
 * unit scale, such as an armature's 0.01, never shrinks what it holds). A
 * bone that does not exist yet, as before its Model loads, lends the
 * parent's own frame. A 2D parent drawn flipped mirrors it across its own
 * origin (`frameScale`), and a frame that mirrors in an isometric scene
 * swaps the child's logical axes (ADR 0063).
 */
function readParentFrame(link: Link): void {
  const { parent, frame } = link
  const scale = frameScale(parent)
  const node = boneNode(link)
  if (!node) frame.matrix.compose(parent.position, parent.node.quaternion, scale)
  else {
    node.updateWorldMatrix(true, false)
    const bone = scratch.bone
    node.matrixWorld.decompose(bone.position, bone.quaternion, bone.scale)
    frame.matrix.compose(bone.position, bone.quaternion, scale)
  }
  frame.swapsAxes = swapsChildAxes(frame.matrix, parent.game.projection)
}

/** The local matrix that puts the child at `world` in the frame it was last placed in; scratch. */
function localMatrixAt(link: Link, world: Pose): THREE.Matrix4 {
  return childLocalMatrix(link.frame, scratch.other.compose(world.position, world.quaternion, world.scale), scratch.matrix)
}

/** The local transform that puts the child at `world` in the frame it was last placed in. */
function localFromWorld(link: Link, world: Pose): void {
  localMatrixAt(link, world).decompose(link.local.position, link.local.quaternion, link.local.scale)
}

/** A script moved the child since its last placement: its new world pose becomes its local one, in the frame it was placed in. */
function absorbWrites(child: Entity, link: Link): void {
  const world = worldPose(child)
  if (samePose(world, link.written)) return
  localFromWorld(link, world)
  copyPose(link.written, world)
}

/**
 * Where an entity stands in the frame it hangs in, and how it is turned
 * there: its own pose for a root. Unlike `localOf` it only reads, so
 * measuring what a child moves never changes where the engine places it. The
 * result may be scratch.
 */
export function framedPose(entity: Entity): Readonly<Pose> {
  const world = worldPose(entity)
  const link = links.get(entity)
  if (!link) return world
  if (samePose(world, link.written)) return link.local
  const { framed } = scratch
  localMatrixAt(link, world).decompose(framed.position, framed.quaternion, framed.scale)
  return framed
}

/** A child's local transform, any world write to it taken in first; null for a root. */
export function localOf(entity: Entity): LocalTransform | null {
  const link = links.get(entity)
  if (!link) return null
  absorbWrites(entity, link)
  return link.local
}

/**
 * Where a child goes now: its local transform in its parent's current frame,
 * after any write to its world pose was taken into its local one. The result
 * is scratch, valid until the next call; null for a root.
 */
export function childTarget(child: Entity): LocalTransform | null {
  const link = links.get(child)
  if (!link) return null
  absorbWrites(child, link)
  readParentFrame(link)
  if (link.keepOnBone && link.boneNode) {
    link.keepOnBone = false
    localFromWorld(link, link.written)
  }
  const { local } = link
  childWorldMatrix(link.frame, scratch.other.compose(local.position, local.quaternion, local.scale), scratch.matrix)
  scratch.matrix.decompose(scratch.target.position, scratch.target.quaternion, scratch.target.scale)
  return scratch.target
}

/** Puts a child at `target` (from `childTarget`) and remembers it, so only a later write counts as a script's. */
export function placeChild(child: Entity, target: LocalTransform): void {
  const link = links.get(child)
  if (!link) return
  copyPose(worldPose(child), target)
  copyPose(link.written, worldPose(child))
}

/** Places a child where its local transform puts it in its parent's frame now; a no-op for a root. */
export function settleChild(child: Entity): void {
  const target = childTarget(child)
  if (target) placeChild(child, target)
}

function isAncestor(candidate: Entity, of: Entity): boolean {
  for (let at: Entity | null = of; at; at = parentOf(at)) if (at === candidate) return true
  return false
}

function attachProblem(child: Entity, parent: Entity | null): string | null {
  if (!child.alive) return 'it was destroyed'
  if (!parent) return null
  if (!parent.alive) return 'the parent was destroyed'
  if (parent.game !== child.game) return 'the parent belongs to another Game'
  if (isAncestor(child, parent)) return 'the entity would hang from itself'
  return null
}

/** Removes the entity from its parent, keeping its world pose; a no-op for a root. */
export function releaseEntity(entity: Entity): void {
  const link = links.get(entity)
  if (!link) return
  absorbWrites(entity, link)
  links.delete(entity)
  const siblings = childLists.get(link.parent)
  const index = siblings ? siblings.indexOf(entity) : -1
  if (siblings && index !== -1) siblings.splice(index, 1)
  attached.get(entity.game)?.delete(entity)
}

function register(child: Entity, link: Link): void {
  links.set(child, link)
  const siblings = childLists.get(link.parent)
  if (siblings) siblings.push(child)
  else childLists.set(link.parent, [child])
  const children = attached.get(child.game)
  if (children) children.add(child)
  else attached.set(child.game, new Set([child]))
}

/** The bone `options` names, none without a parent; a value that is no node name (scene JSON is external data) warns and hangs the child from the parent itself. */
function boneOption(child: Entity, parent: Entity | null, bone: unknown): string | null {
  if (!parent || bone === undefined || bone === '') return null
  if (typeof bone === 'string') return bone
  console.warn(`[waica] "${child.name}" names the bone ${JSON.stringify(bone)}, which is not a node name; it hangs from "${parent.name}" itself`)
  return null
}

function hangsFrom(child: Entity, parent: Entity | null, bone: string | null): boolean {
  return parentOf(child) === parent && boneOf(child) === bone
}

/**
 * Hangs `child` from `parent` (null detaches it, keeping it where it is) and
 * places it at once, so its components see it where it hangs. Refuses, warns
 * and returns false when either was destroyed, they belong to different Games
 * or `parent` is `child` or hangs from it.
 */
export function attachEntity(child: Entity, parent: Entity | null, options: EntityAttachOptions = {}): boolean {
  const problem = attachProblem(child, parent)
  if (problem !== null) {
    console.warn(`[waica] cannot attach "${child.name}" to "${parent?.name ?? '(none)'}": ${problem}`)
    return false
  }
  const bone = boneOption(child, parent, options.bone)
  // Its motion is measured in the frame it hangs in: another parent's or bone's is another one. It went nowhere, so a camera that follows it goes on.
  if (!hangsFrom(child, parent, bone)) child.stepMotion.cut()
  releaseEntity(child)
  if (!parent) return true
  const frame: ChildFrame = { matrix: new THREE.Matrix4(), swapsAxes: false }
  const link: Link = { parent, bone, boneQuery: boneQueryOf(bone), boneNode: null, keepOnBone: false, local: pose(), written: pose(), frame }
  readParentFrame(link)
  const world = worldPose(child)
  if (options.keep === 'local') copyPose(link.local, world)
  else localFromWorld(link, world)
  link.keepOnBone = options.keep !== 'local' && bone !== null && link.boneNode === null
  // What it holds now is no script's write: the placement below starts from the local transform just set.
  copyPose(link.written, world)
  register(child, link)
  settleChild(child)
  return true
}
