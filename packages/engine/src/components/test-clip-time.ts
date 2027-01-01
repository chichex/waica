// Fixtures of the tests of the second a game chooses (issue #562).
import * as THREE from 'three/webgpu'
import { Component } from '../component.js'

/** The left leg from upright to 90° about x in `seconds`, so its angle tells the second. */
const raising = (name: string, seconds: number): THREE.AnimationClip =>
  new THREE.AnimationClip(name, seconds, [new THREE.QuaternionKeyframeTrack('legL.quaternion', [0, seconds], [0, 0, 0, 1, Math.SQRT1_2, 0, 0, Math.SQRT1_2])])

/** `sweep` lasts 1 s, `nod` 2 s, and `dash` travels 2 along +z in 1 s. */
export const CLIPS: readonly THREE.AnimationClip[] = [
  raising('sweep', 1),
  raising('nod', 2),
  new THREE.AnimationClip('dash', 1, [new THREE.VectorKeyframeTrack('root.position', [0, 1], [0, 0, 0, 0, 0, 2])]),
]

export const MIX = { param: 'speed', points: [{ clip: 'idle', at: 0 }, { clip: 'walk', at: 1 }] }

/** The facing that a StateMachine's directional contract reads. */
export class Compass extends Component {
  static override componentName = 'Compass'
  heading = 'e'
  getAnimationFacing(): string {
    return this.heading
  }
}

/** The warnings that contain `text`. */
export const warnings = (warn: { mock: { calls: unknown[][] } }, text: string): number =>
  warn.mock.calls.filter(([message]) => String(message).includes(text)).length
