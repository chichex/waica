// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { frustumOf } from './in-view.js'
import { SkeletonMotion } from './skeleton-motion.js'
import { StepMotion } from './step-motion.js'

// Issue #559: what is hung under an animated Model after its skeleton was first
// measured is drawn between its two poses like the rest (ADR 0074). The Game
// that drives a SkeletonMotion is in game-step-interpolation-skeleton.test.ts.

afterEach(() => {
  vi.restoreAllMocks()
})

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
camera.position.z = 20
camera.updateMatrixWorld()
const VIEW = frustumOf(camera)

const newMesh = (): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())

interface Model {
  readonly root: THREE.Group
  readonly bone: THREE.Bone
  readonly body: THREE.Mesh
}

function model(): Model {
  const [root, bone, body] = [new THREE.Group(), new THREE.Bone(), newMesh()]
  root.add(bone, body)
  return { root, bone, body }
}

interface Character extends Model {
  readonly skeleton: SkeletonMotion
}

/** A character whose Model was just built: no step has run yet. */
function built(): Character {
  const skeleton = new SkeletonMotion()
  const clone = model()
  skeleton.follow(clone.root)
  return { skeleton, ...clone }
}

/** A Simulation Step in which `work` runs. */
function step({ skeleton }: Character, work: () => void = () => {}): void {
  skeleton.root?.updateMatrixWorld(true)
  skeleton.begin(VIEW)
  work()
  skeleton.end()
  skeleton.root?.updateMatrixWorld(true)
}

/** A character after its first measured step. */
function measured(): Character {
  const character = built()
  step(character)
  return character
}

/** Moves each a unit along x. */
const advance = (...nodes: THREE.Object3D[]) => (): void => {
  for (const node of nodes) node.position.x += 1
}

/** Where a frame half a step behind draws each along x, the nodes put back after it. */
function halfBehind({ skeleton }: Character, ...nodes: THREE.Object3D[]): number[] {
  const restores = skeleton.poseBehind(0.5)
  const drawn = nodes.map((node) => node.position.x)
  for (const restore of restores) restore()
  return drawn
}

const numbersOf = ({ position, quaternion, rotation }: THREE.Object3D): unknown[] => [position.toArray(), quaternion.toArray(), rotation.toArray()]

it('draws a node added after the first measured step half way, in its place and in its turn', () => {
  const character = measured()
  const { skeleton, bone } = character
  const node = new THREE.Group()
  bone.add(node)

  step(character, () => {
    advance(bone, node)()
    bone.rotation.y += 0.4
    node.rotation.y += 0.4
  })
  const stood = [numbersOf(bone), numbersOf(node)]
  const restores = skeleton.poseBehind(0.5)

  for (const drawn of [bone, node]) {
    expect(drawn.position.x).toBeCloseTo(0.5, 12)
    expect(drawn.rotation.y).toBeCloseTo(0.2, 12)
  }
  for (const restore of restores) restore()
  expect([numbersOf(bone), numbersOf(node)]).toEqual(stood)
})

/** Where a node is before it is added under the Model: nowhere, or under another parent far off. */
const ORIGINS: readonly { from: string; hang: (node: THREE.Object3D) => void }[] = [
  { from: 'nowhere', hang: () => {} },
  { from: 'another parent', hang: (node) => new THREE.Group().add(node).position.set(5, 5, 0) },
]

describe('the step in which a node is added', () => {
  it.each(ORIGINS)('draws one that comes from $from where it stands, and between its two poses from the next', ({ hang }) => {
    const character = measured()
    const { bone } = character
    const node = new THREE.Group()
    hang(node)

    step(character, () => {
      advance(bone)()
      bone.add(node)
      node.position.set(1, 0, 0)
    })
    expect(halfBehind(character, bone, node)).toEqual([0.5, 1])

    step(character, advance(bone, node))
    expect(halfBehind(character, bone, node)).toEqual([1.5, 1.5])
  })
})

describe('a node that is taken out', () => {
  it.each([
    { when: 'during the step', during: true },
    { when: 'after the step', during: false },
  ])('$when is not moved, the rest goes on between its poses, and it leaves the list', ({ during }) => {
    const character = measured()
    const { bone } = character
    const node = new THREE.Group()
    bone.add(node)

    step(character, () => {
      advance(bone, node)()
      if (during) node.removeFromParent()
    })
    node.removeFromParent()
    expect(halfBehind(character, bone, node)).toEqual([0.5, 1])

    step(character, advance(bone, node))
    expect(halfBehind(character, bone, node)).toEqual([1.5, 2])
  })
})

describe('a node moved to another parent', () => {
  it.each([
    { when: 'during the step', during: true },
    { when: 'after the step', during: false },
  ])('$when is drawn where it stands, and between two poses in its new one from the next step', ({ during }) => {
    const character = measured()
    const { root, bone } = character
    const other = new THREE.Bone()
    const node = new THREE.Group()
    root.add(other)
    bone.add(node)
    const move = (): void => {
      other.add(node)
    }

    step(character, () => {
      advance(bone, other, node)()
      if (during) move()
    })
    if (!during) move()
    expect(halfBehind(character, bone, other, node)).toEqual([0.5, 0.5, 1])

    step(character, advance(bone, node))
    expect(halfBehind(character, bone, node)).toEqual([1.5, 1.5])
  })
})

it('keeps a cut that waits for the next step for the nodes that stay, when the list changes', () => {
  const character = measured()
  const { skeleton, bone } = character
  skeleton.cut()
  bone.add(new THREE.Group())

  step(character, advance(bone))

  expect(halfBehind(character, bone)).toEqual([1])
})

it('starts over with another clone, and follows what is hung on it later', () => {
  const character = measured()
  const { skeleton, bone } = character
  step(character, advance(bone))
  const clone = model()
  skeleton.follow(clone.root)
  expect(halfBehind(character, bone)).toEqual([1])

  step(character, advance(clone.bone, bone))
  expect(halfBehind(character, clone.bone, bone)).toEqual([1, 2])

  const node = new THREE.Group()
  clone.bone.add(node)
  step(character, advance(clone.bone, node))
  expect(halfBehind(character, clone.bone, node)).toEqual([1.5, 0.5])
})

describe('the meshes that say whether the character is in view', () => {
  it('are listed again with the nodes', () => {
    const character = measured()
    const { root, bone, body } = character
    root.add(newMesh())
    step(character)
    // Still shown, so nothing but the new list has the mesh that is in view.
    body.position.x = 1000

    step(character, advance(bone))

    expect(halfBehind(character, bone)).toEqual([0.5])
  })

  it('are asked for again when the game takes the only one out, and hangs another some steps later', () => {
    const character = measured()
    const { root, bone, body } = character
    step(character, () => body.removeFromParent())
    step(character)
    step(character)
    const other = newMesh()
    bone.add(other)

    step(character, advance(bone, other))

    expect(halfBehind(character, bone, other)).toEqual([0.5, 0.5])
    expect(root.children).not.toContain(body)
  })

  it('are asked for again when the game hides them all and hangs a new one in the same step', () => {
    const character = measured()
    const { root, bone, body } = character
    const other = newMesh()
    step(character, () => {
      body.visible = false
      root.add(other)
    })

    step(character, advance(bone, other))

    expect(halfBehind(character, bone, other)).toEqual([0.5, 0.5])
  })

})

it.each([
  { how: 'hidden as a whole', leave: (root: THREE.Object3D) => { root.visible = false } },
  { how: 'out of the view', leave: (root: THREE.Object3D) => { root.position.x = 1000 } },
])('neither walks the tree of a character $how nor measures its nodes', ({ leave }) => {
  const character = measured()
  const { root, bone } = character
  leave(root)
  bone.add(new THREE.Group())
  const walk = vi.spyOn(root, 'traverse')
  const begin = vi.spyOn(StepMotion.prototype, 'begin')

  step(character, advance(bone))
  step(character, advance(bone))

  expect(walk).not.toHaveBeenCalled()
  expect(begin).not.toHaveBeenCalled()
})

it('follows a node hung out of view from its first whole step back in view', () => {
  const character = measured()
  const { root, bone } = character
  const node = new THREE.Group()
  root.position.x = 1000
  step(character)
  bone.add(node)
  step(character)
  root.position.x = 0

  step(character, advance(bone, node))

  expect(halfBehind(character, bone, node)).toEqual([0.5, 0.5])
})
