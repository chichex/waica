import * as THREE from 'three/webgpu'
import { isInView } from './in-view.js'
import { moveBehind, StepMotion } from './step-motion.js'

/** A node of a Model's clone, a bone or a rigid piece, and what it moved in its parent's frame. */
interface NodeMotion {
  readonly node: THREE.Object3D
  readonly motion: StepMotion
}

function nodesUnder(root: THREE.Object3D | null): THREE.Object3D[] {
  const nodes: THREE.Object3D[] = []
  root?.traverse((node) => nodes.push(node))
  return nodes
}

/**
 * What the skeleton of an animated Model moved in the last Simulation Step
 * (ADR 0074), measured only in a Game with `GameOptions.interpolate` and in
 * the steps that begin with the Model in view. After any other step it is
 * still, whatever its nodes did before, so a character that nobody sees costs
 * the question and no more.
 */
export class SkeletonMotion {
  private followed: THREE.Object3D | null = null
  /** The meshes under the root, which say whether it is in view; null until a step asks. */
  private meshes: readonly THREE.Object3D[] | null = null
  /** Every node under the root; empty until a step is measured. */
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
    this.meshes ??= nodesUnder(this.root).filter((node) => node instanceof THREE.Mesh)
    this.isMeasured = this.meshes.some((mesh) => isInView(mesh, frustum))
    if (!this.isMeasured) return
    if (this.nodes.length === 0) this.nodes = nodesUnder(this.root).map((node) => ({ node, motion: new StepMotion() }))
    for (const { node, motion } of this.nodes) motion.begin(node.position, node.quaternion)
  }

  /** The pose goes to another one at once, instead of moving there, in the step that runs. */
  cut(): void {
    for (const { motion } of this.nodes) motion.cut()
  }

  /** The step left the nodes as they are. */
  end(): void {
    if (!this.isMeasured) return
    for (const { node, motion } of this.nodes) motion.end(node.position, node.quaternion)
    this.moved = this.nodes.filter(({ motion }) => !motion.isStill)
  }

  /** Poses the nodes `back` of the step's motion behind, and returns how to put each one back. */
  poseBehind(back: number): (() => void)[] {
    return this.moved.map(({ node, motion }) => moveBehind(node, motion, back))
  }
}
