// The turns a game gives bones over what the clips leave (issue #566, ADR 0095).
// In each step the turned bones go back to what the clips left before the mixer
// runs and take their turn after it, so a turn is never added to itself, whether
// or not the mixer writes the bone again.
import * as THREE from 'three/webgpu'
import { jointsNamed } from './animator-root-motion.js'

/** The turn of one bone, in radians around the x, y and z of the character, in XYZ order. */
export type BoneTurn = readonly [number, number, number]

type Warn = (key: string, message: string) => void

const EULER = new THREE.Euler()
const TURN = new THREE.Quaternion()
const ABOVE = new THREE.Quaternion()

const isTurn = (value: unknown): value is BoneTurn => Array.isArray(value) && value.length === 3 && value.every((angle) => Number.isFinite(angle))

/** Turns `bone` by `turn` in the axes of `character`, through the rotations between the two as they stand now. */
function turnBone(bone: THREE.Bone, character: THREE.Object3D, [x, y, z]: BoneTurn): void {
  ABOVE.identity()
  for (let node = bone.parent; node && node !== character; node = node.parent) ABOVE.premultiply(node.quaternion)
  bone.quaternion.premultiply(ABOVE).premultiply(TURN.setFromEuler(EULER.set(x, y, z))).premultiply(ABOVE.invert())
}

export class BoneTurns {
  /** What the game asked, by bone name: it outlives a rebuilt Model. */
  private readonly asked = new Map<string, BoneTurn>()
  /** What the clips left on each bone that has its turn on it now. */
  private readonly under = new Map<THREE.Bone, THREE.Quaternion>()

  constructor(private readonly warn: Warn) {}

  /** Keeps the turn of `bone` from the next `apply` on; null takes it out. */
  set(bone: string, turn: BoneTurn | null): void {
    if (turn === null) this.asked.delete(bone)
    else if (isTurn(turn)) this.asked.set(bone, [...turn])
    else this.warn(`bone-turn:value:${bone}`, `setBoneTurn("${bone}") needs three finite numbers or null; ignored`)
  }

  /** Puts every turned bone back as the clips left it. */
  restore(): void {
    for (const [bone, left] of this.under) bone.quaternion.copy(left)
    this.under.clear()
  }

  /**
   * Turns the joints of `model` as asked, over the pose they are in, a parent
   * before what hangs from it. It needs a `restore` since the last one. A name
   * the Model does not have warns once `isBuilt`: before that its bones may be
   * on their way.
   */
  apply(model: THREE.Object3D, character: THREE.Object3D, isBuilt: boolean): void {
    if (this.asked.size === 0) return
    const joints = jointsNamed(model, this.asked)
    for (const [name, bone] of joints) {
      const turn = this.asked.get(name)
      if (!turn) continue
      this.under.set(bone, bone.quaternion.clone())
      turnBone(bone, character, turn)
    }
    if (!isBuilt) return
    for (const name of this.asked.keys()) {
      if (!joints.has(name)) this.warn(`bone-turn:${name}`, `setBoneTurn: the Model has no bone "${name}"`)
    }
  }

  /**
   * Runs a change of the mixer over the pose with no turn, since three reads the
   * bone as an action starts and writes it as the last one of it stops. What the
   * change leaves on a bone is what the clips left there, and the bone goes on
   * showing its turn until the next step.
   */
  beneath(change: () => void): void {
    const turned = [...this.under].map(([bone, left]) => {
      const shown = bone.quaternion.clone()
      bone.quaternion.copy(left)
      return { bone, left, shown }
    })
    change()
    for (const { bone, left, shown } of turned) {
      left.copy(bone.quaternion)
      bone.quaternion.copy(shown)
    }
  }
}
