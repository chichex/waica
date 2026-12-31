// Test support for the brush that paints the copies of a Model (issue #489), excluded from builds.
import { readModelCopies, THREE, type CopyPlace, type ModelCopy } from '@waica/engine'

/** Chance that falls the same in every run. */
export function seededChance(): () => number {
  let state = 489
  return () => {
    state = (state * 48271) % 2147483647
    return state / 2147483647
  }
}

/** The copies that a scene file holds, failing for a text that cannot be read. */
export function placesOf(copies: unknown): readonly CopyPlace[] {
  const { places, problem } = readModelCopies(copies)
  if (problem !== null) throw new Error(`expected copies that can be read: ${problem}`)
  return places
}

/** Where a copy puts the model, in the frame of its entity. */
export function matrixOf({ position, rotation = [0, 0, 0], scale = [1, 1, 1] }: ModelCopy): THREE.Matrix4 {
  const [x, y, z] = rotation
  const radians = THREE.MathUtils.degToRad
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(radians(x), radians(y), radians(z), 'XYZ'))
  return new THREE.Matrix4().compose(new THREE.Vector3(...position), turn, new THREE.Vector3(...scale))
}
