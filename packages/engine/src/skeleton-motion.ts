import * as THREE from 'three/webgpu'
import { isInView, isShown } from './in-view.js'
import { moveBehind, StepMotion } from './step-motion.js'

/** A node of a Model's clone, a bone, a rigid piece or what the game hung there, and what it moved in its parent's frame. */
interface NodeMotion {
  readonly node: THREE.Object3D
  readonly motion: StepMotion
  /** What it hung from as the step started: a move is only measured, and drawn, in that frame. */
  parent: THREE.Object3D | null
}

function nodesUnder(root: THREE.Object3D): THREE.Object3D[] {
  const nodes: THREE.Object3D[] = []
  root.traverse((node) => nodes.push(node))
  return nodes
}

const meshesAmong = (nodes: readonly THREE.Object3D[]): THREE.Object3D[] => nodes.filter((node) => node instanceof THREE.Mesh)

/** Whether nothing from the mesh up to `root` hides it, and it still hangs from it. */
function isShownUnder(mesh: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = mesh; at; at = at.parent) {
    if (!at.visible) return false
    if (at === root) return true
  }
  return false
}

/** Whether a Model that is shown shows none of these meshes: the game took them out or hid them, and may have hung others. */
function showsNoneOf(root: THREE.Object3D, meshes: readonly THREE.Object3D[]): boolean {
  return !meshes.some((mesh) => isShownUnder(mesh, root)) && isShown(root)
}

/** Whether `root` and what hangs from it are still the nodes of the list, in its order. */
function isListOf(list: readonly NodeMotion[], root: THREE.Object3D): boolean {
  let count = 0
  let isSame = true
  root.traverse((node) => {
    isSame &&= list[count]?.node === node
    count += 1
  })
  return isSame && count === list.length
}

/** One that `isLate` was hung after the list was first made: unlike the first ones, it is measured from this step on. */
function nodeMotion(node: THREE.Object3D, isLate: boolean): NodeMotion {
  const motion = new StepMotion()
  // A new motion is cut; ending one where the node stands takes the cut away, having moved nothing.
  if (isLate) motion.end(node.position, node.quaternion)
  return { node, motion, parent: node.parent }
}

/**
 * What the skeleton of an animated Model moved in the last Simulation Step
 * (ADR 0074), measured only in a Game with `GameOptions.interpolate` and in
 * the steps that begin with the Model in view. After any other step it is
 * still, whatever its nodes did before, so a character that nobody sees costs
 * the question and no more. Except a Model that is shown while all the meshes
 * it knows are hidden or gone: each step walks its tree, in view or not, to
 * find the ones that may have been hung.
 */
export class SkeletonMotion {
  private followed: THREE.Object3D | null = null
  /** The meshes under the root, which say whether it is in view; null until a step asks. */
  private meshes: readonly THREE.Object3D[] | null = null
  /** Every node under the root, as the last measured step found them; empty until one is. */
  private nodes: readonly NodeMotion[] = []
  /** The ones that the last step moved, if it was measured. */
  private moved: readonly NodeMotion[] = []
  private isMeasured = false

  /** The Model's clone, or null without one; `follow` changes it. */
  get root(): THREE.Object3D | null {
    return this.followed
  }

  /** Whether a frame between the two steps draws every node exactly where it stands. */
  get isStill(): boolean {
    return this.moved.length === 0
  }

  /** From here on it measures what hangs from `root`, or nothing. It starts over: two builds of a Model have no pose in between. */
  follow(root: THREE.Object3D | null): void {
    this.followed = root
    this.meshes = null
    this.nodes = []
    this.moved = []
    this.isMeasured = false
  }

  /** The step starts with the nodes as they are, seen or not through `frustum`. */
  begin(frustum: THREE.Frustum): void {
    this.moved = []
    const { root } = this
    if (!root) return
    if (this.meshes === null || showsNoneOf(root, this.meshes)) this.meshes = meshesAmong(nodesUnder(root))
    this.isMeasured = this.meshes.some((mesh) => isInView(mesh, frustum))
    if (!this.isMeasured) return
    if (!isListOf(this.nodes, root)) this.listAgain(root)
    for (const each of this.nodes) {
      each.parent = each.node.parent
      each.motion.begin(each.node.position, each.node.quaternion)
    }
  }

  /** The pose goes to another one at once, instead of moving there, in the step that runs. */
  cut(): void {
    for (const { motion } of this.nodes) motion.cut()
  }

  /** The step left the nodes as they are; one that it hung elsewhere did not move there. */
  end(): void {
    if (!this.isMeasured) return
    for (const { node, motion, parent } of this.nodes) {
      if (node.parent !== parent) motion.cut()
      motion.end(node.position, node.quaternion)
    }
    this.moved = this.nodes.filter(({ motion }) => !motion.isStill)
  }

  /** Poses the nodes `back` of the step's motion behind, and returns how to put each one back. */
  poseBehind(back: number): (() => void)[] {
    // A game may hang one elsewhere after the step too, in `onFrame` or between frames.
    const inPlace = this.moved.filter(({ node, parent }) => node.parent === parent)
    return inPlace.map(({ node, motion }) => moveBehind(node, motion, back))
  }

  /** Lists what hangs from `root` now: a node that was there goes on with its motion. */
  private listAgain(root: THREE.Object3D): void {
    const found = nodesUnder(root)
    const known = new Map(this.nodes.map((each) => [each.node, each]))
    const isLate = this.nodes.length > 0
    this.nodes = found.map((node) => known.get(node) ?? nodeMotion(node, isLate))
    this.meshes = meshesAmong(found)
  }
}
