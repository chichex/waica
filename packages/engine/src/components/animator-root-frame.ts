import * as THREE from 'three/webgpu'

/** Uses three's actual factory, including the one GLTFLoader installs for CUBICSPLINE. */
export function rootInterpolant(track: THREE.KeyframeTrack): Pick<THREE.Interpolant, 'evaluate'> {
  // three's public types omit createInterpolant. Check the boundary rather than guessing the interpolation mode.
  const factory: unknown = Reflect.get(track, 'createInterpolant')
  const interpolant: unknown = typeof factory === 'function' && Reflect.apply(factory, track, [new Float64Array(track.getValueSize())])
  if (!(interpolant instanceof THREE.Interpolant)) throw new TypeError('Expected a three.js root track interpolant')
  return interpolant
}

/** Changes a base track's sample, after interpolation and before three blends it with any other action. */
function compensate(track: THREE.KeyframeTrack, project: (sample: ArrayLike<number>, into: THREE.TypedArray) => void): THREE.KeyframeTrack {
  return Object.assign(track.clone(), {
    createInterpolant: () => {
      const interpolant = rootInterpolant(track)
      const evaluate = interpolant.evaluate.bind(interpolant)
      interpolant.evaluate = (time) => {
        const sample = evaluate(time)
        project(sample, sample)
        return sample
      }
      return interpolant
    },
  })
}

const UP = new THREE.Vector3(0, 1, 0)

/** The joint's parent frame in entity space at rest. Ancestor tracks are not extracted. */
export class RootFrame {
  readonly basis = new THREE.Matrix3()
  private readonly upInParent: THREE.Vector3
  private readonly fromRest: THREE.Quaternion
  private readonly relative = new THREE.Quaternion()

  constructor(bone: THREE.Bone, entity: THREE.Object3D) {
    const linear = new THREE.Matrix3()
    const axes = new THREE.Matrix3()
    const orientation = new THREE.Matrix4()
    const signs = new THREE.Vector3()
    for (let node = bone.parent; node && node !== entity; node = node.parent) {
      if (node.matrixAutoUpdate) node.updateMatrix()
      this.basis.premultiply(linear.setFromMatrix4(node.matrix))
      const { x, y, z } = node.scale
      signs.set(x < 0 ? -1 : 1, y < 0 ? -1 : 1, z < 0 ? -1 : 1)
      orientation.makeRotationFromQuaternion(node.quaternion).scale(signs)
      axes.premultiply(linear.setFromMatrix4(orientation))
    }
    // An axis of rotation is an axial vector: it changes sign under reflection.
    const handedness = axes.determinant() < 0 ? -1 : 1
    this.upInParent = UP.clone().applyMatrix3(axes.transpose()).multiplyScalar(handedness).normalize()
    this.fromRest = bone.quaternion.clone().invert()
  }

  /** Whether the parent's plane and vertical are already the entity's (possibly scaled or yawed). */
  get upright(): boolean {
    const m = this.basis.elements
    return Math.abs(m[1]) + Math.abs(m[3]) + Math.abs(m[5]) + Math.abs(m[7]) < 1e-12
  }

  /** Holds horizontal travel at rest while preserving the sample's height in entity space. */
  holdPosition(track: THREE.KeyframeTrack, position: THREE.Vector3): THREE.KeyframeTrack {
    const level = this.leveller(position.clone())
    const point = new THREE.Vector3()
    return compensate(track, (sample, into) => {
      level(point.fromArray(sample)).toArray(into)
    })
  }

  /**
   * `holdPosition` at the track's first key, written into its keys: an additive
   * layer subtracts the values themselves. A glTF cubic spline's in-tangent,
   * value and out-tangent all lose their horizontal part.
   */
  holdKeys(track: THREE.KeyframeTrack): THREE.KeyframeTrack {
    const held = track.clone()
    const { values } = held
    const size = held.getValueSize()
    const cubic = size === 9
    const at = cubic ? 3 : 0
    const point = new THREE.Vector3()
    const level = this.leveller(new THREE.Vector3().fromArray(values, at))
    const levelTangent = this.leveller(new THREE.Vector3())
    for (let base = 0; base < values.length; base += size) {
      level(point.fromArray(values, base + at)).toArray(values, base + at)
      if (!cubic) continue
      for (const tangent of [0, 6]) levelTangent(point.fromArray(values, base + tangent)).toArray(values, base + tangent)
    }
    return held
  }

  /** Takes from a point what it strays horizontally from `from` in entity space, keeping its height there. */
  private leveller(from: THREE.Vector3): (point: THREE.Vector3) => THREE.Vector3 {
    const inverse = this.basis.clone().invert()
    return (point) => {
      point.sub(from).applyMatrix3(this.basis)
      return point.set(0, point.y, 0).applyMatrix3(inverse).add(from)
    }
  }

  /** In entity space the sample relative to rest is twist · swing: extract only its twist about +Y. */
  twistOf(sample: ArrayLike<number>): number {
    const { x, y, z, w } = this.relative.fromArray(sample).multiply(this.fromRest)
    const up = this.upInParent
    const vertical = x * up.x + y * up.y + z * up.z
    if (Math.hypot(vertical, w) < 1e-12) return 0
    return 2 * Math.atan2(vertical, w)
  }

  /** Counter-rotates kept position offsets by the twist transferred to the entity when rootTurn runs without rootMotion. */
  holdTurnPosition(track: THREE.KeyframeTrack, rotation: THREE.KeyframeTrack, position: THREE.Vector3): THREE.KeyframeTrack {
    const rest = position.clone()
    const inverse = this.basis.clone().invert()
    const rotInterpolant = rootInterpolant(rotation)
    const initial = this.twistOf(rotInterpolant.evaluate(0))
    const offset = new THREE.Vector3()
    const unturn = new THREE.Quaternion()
    return Object.assign(track.clone(), {
      createInterpolant: () => {
        const interpolant = rootInterpolant(track)
        const evaluate = interpolant.evaluate.bind(interpolant)
        interpolant.evaluate = (time) => {
          const sample = evaluate(time)
          const angle = this.twistOf(rotInterpolant.evaluate(time)) - initial
          unturn.setFromAxisAngle(UP, -angle)
          offset.fromArray(sample).sub(rest).applyMatrix3(this.basis).applyQuaternion(unturn).applyMatrix3(inverse).add(rest).toArray(sample)
          return sample
        }
        return interpolant
      },
    })
  }

  /** Removes only the twist transferred to the entity, keeping the initial facing and the swing. */
  holdTurn(track: THREE.KeyframeTrack): THREE.KeyframeTrack {
    const initial = this.twistOf(rootInterpolant(track).evaluate(0))
    const unturn = new THREE.Quaternion()
    const pose = new THREE.Quaternion()
    return compensate(track, (sample, into) => {
      const angle = this.twistOf(sample) - initial
      unturn.setFromAxisAngle(this.upInParent, -angle)
      pose.fromArray(sample).premultiply(unturn).toArray(into)
    })
  }
}
