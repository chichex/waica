// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { CopiesDrawing } from './model-copies-mesh.js'
import { readModelCopies } from './model-copies.js'
import { beforeRender, copyMeshes, drawnAt, inShadowMap, lookingFrom } from './test-model-copies.js'
import { defined } from './test-support.js'

/** Unit boxes at these places of the x and z axes, under a root of their own. */
function boxesAt(places: [x: number, z: number][], y = 0): { drawing: CopiesDrawing; root: THREE.Group; seen: THREE.InstancedMesh; casting: THREE.InstancedMesh } {
  const root = new THREE.Group()
  const drawing = new CopiesDrawing(root, { cast: true, receive: true })
  drawing.place(placesAt(places, y))
  drawing.draw(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()))
  const { seen, casting } = copyMeshes(root)
  return { drawing, root, seen: defined(seen[0]), casting: defined(casting[0]) }
}

const placesAt = (places: [x: number, z: number][], y = 0) => readModelCopies(places.map(([x, z]) => ({ position: [x, y, z] }))).places

describe('the copies a camera draws (issue #482)', () => {
  it('are only the ones it sees, and others when it turns', () => {
    const { drawing, seen } = boxesAt([[2, -10], [4, 10], [-1, -10], [3, 10], [80, -10]])

    beforeRender(seen, lookingFrom([0, 0, 0], [0, 0, -1]))
    expect(drawnAt(seen)).toEqual([2, -1])
    expect(drawing.count).toEqual({ total: 5, drawn: 2 })

    beforeRender(seen, lookingFrom([0, 0, 0], [0, 0, 1]))
    expect(drawnAt(seen)).toEqual([4, 3])
    beforeRender(seen, lookingFrom([0, 0, 0], [0, 1, 0]))
    expect(drawnAt(seen)).toEqual([])
    expect(drawing.count).toEqual({ total: 5, drawn: 0 })
  })

  it('count the whole of each one: a copy whose centre is out of view and not its side', () => {
    const { seen } = boxesAt([[0, 0.3], [0, 3]])

    beforeRender(seen, lookingFrom([0, 0, 0], [0, 0, -1]))

    expect(drawnAt(seen)).toHaveLength(1)
  })
})

describe('the order a camera draws the copies in (issue #482)', () => {
  it('is the nearest first, and the one of the list at the same distance', () => {
    const { seen } = boxesAt([[1, -30], [2, -10], [3, -20], [-2, -10]])
    beforeRender(seen, lookingFrom([0, 0, 0], [0, 0, -1]))
    expect(drawnAt(seen)).toEqual([2, -2, 3, 1])
  })

  it('is the farthest first for a transparent material', () => {
    const { seen } = boxesAt([[2, -10], [1, -30], [3, -20]])
    seen.material = new THREE.MeshStandardMaterial({ transparent: true })
    beforeRender(seen, lookingFrom([0, 0, 0], [0, 0, -1]))
    expect(drawnAt(seen)).toEqual([1, 3, 2])
  })
})

describe('the copies a camera draws, from one frame to another (issue #482)', () => {
  it('follow their entity wherever it goes, stretched and turned', () => {
    const { root, seen } = boxesAt([[0, -10], [2, -10]])
    const ahead = lookingFrom([0, 0, 0], [0, 0, -1])
    root.scale.set(30, 1, 1)
    // The second one is now 60 to the side, and 30 wide.
    beforeRender(seen, ahead)
    expect(drawnAt(seen)).toEqual([0])

    root.scale.set(1, 1, 1)
    root.rotation.y = Math.PI
    beforeRender(seen, ahead)
    expect(drawnAt(seen)).toEqual([])
  })

  it('go to the GPU again only when they are others than before', () => {
    const { drawing, seen } = boxesAt([[0, -10], [1, -10], [0, 10]])
    const [ahead, behind] = [lookingFrom([0, 0, 0], [0, 0, -1]), lookingFrom([0, 0, 0], [0, 0, 1])]
    beforeRender(seen, ahead)
    const first = seen.instanceMatrix.version
    beforeRender(seen, ahead)
    expect(seen.instanceMatrix.version).toBe(first)

    beforeRender(seen, behind)
    expect(seen.instanceMatrix.version).toBeGreaterThan(first)
    const second = seen.instanceMatrix.version
    drawing.place(placesAt([[0, -10], [1, -10], [0, 10]]))
    beforeRender(seen, behind)
    expect(seen.instanceMatrix.version).toBeGreaterThan(second)
  })
})

/** The cameras three draws a shadow map from, for a light that lights the origin and what is above it. */
const LIGHTS: Record<string, () => THREE.Camera> = {
  Sun: () => lookingFrom([0, 30, 0], [0, 0, 0], new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 60)),
  SpotLight: () => lookingFrom([0, 30, 0], [0, 0, 0], new THREE.PerspectiveCamera(30, 1, 0.1, 60)),
  'a side of a PointLight': () => lookingFrom([0, 30, 0], [0, 0, 0], new THREE.PerspectiveCamera(90, 1, 0.1, 60)),
}

describe.each(Object.entries(LIGHTS))('the copies in the shadow map of %s (issue #482)', (_, light) => {
  it('are the ones the light reaches, also out of the frame, and the camera’s stay as they were', () => {
    // High over the origin, and far to the side in front of the camera.
    const { seen, casting } = boxesAt([[0, 0], [0.5, 0], [40, -60]], 20)
    beforeRender(seen, lookingFrom([40, 20, -50], [40, 20, -60]))
    const kept = { at: drawnAt(seen), version: seen.instanceMatrix.version }
    expect(kept.at).toEqual([40])

    expect(inShadowMap(casting, light(), () => drawnAt(casting))).toEqual([0, 0.5])

    expect({ at: drawnAt(seen), version: seen.instanceMatrix.version }).toEqual(kept)
    expect(casting.count).toBe(0)
    expect(casting.instanceMatrix).not.toBe(seen.instanceMatrix)
  })
})

const LIMITS = { starts: [30], end: 60 }

/** Copies along the z axis under a root, with a lighter version of another size, and the origin they are seen from. */
function versionsAt(z: number[]) {
  const { drawing, root } = boxesAt(z.map((each, index) => [index, each]))
  drawing.draw(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial()), 1)
  const { seen, casting } = copyMeshes(root)
  /** The x of the copies that the full version and the lighter one draw. */
  const drawn = (): number[][] => {
    for (const mesh of seen) beforeRender(mesh, lookingFrom([0, 0, 0], [0, 0, -1]))
    return seen.map(drawnAt)
  }
  return { drawing, root, casting, eye: new THREE.Vector3(), drawn }
}

describe('copies with a lighter version (issue #487)', () => {
  it('draw each its own, near and far, and none past the end', () => {
    const { drawing, eye, drawn } = versionsAt([-10, -29, -31, -59, -61])

    expect(drawing.choose(eye, LIMITS)).toEqual({ versions: [2, 2], none: 1 })
    expect(drawn()).toEqual([[0, 1], [2, 3]])
    expect(drawing.count).toEqual({ total: 5, drawn: 4 })
  })

  it('are measured where the entity puts them, whatever its scale', () => {
    const { drawing, root, eye } = versionsAt([-10, -20])
    root.scale.setScalar(2)
    expect(drawing.choose(eye, LIMITS)).toEqual({ versions: [1, 1], none: 0 })
    root.scale.setScalar(1)
    root.position.z = -45
    expect(drawing.choose(eye, LIMITS)).toEqual({ versions: [0, 1], none: 1 })
  })

  it('keep theirs near the limit, also when the game gives them other places or the file arrives again', () => {
    const { drawing, eye, drawn } = versionsAt([-31, -29])
    drawing.choose(eye, LIMITS)
    drawing.place(placesAt([[0, -29], [1, -29.5]]))
    expect(drawn()).toEqual([[1], [0]])

    expect(drawing.choose(eye, LIMITS)).toEqual({ versions: [1, 1], none: 0 })
    drawing.draw(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial()))
    expect(drawing.choose(eye, LIMITS)).toEqual({ versions: [1, 1], none: 0 })
  })

  it('cast the shadow of the version the camera draws, however near the light is, and none past the end', () => {
    const { drawing, eye, casting } = versionsAt([-10, -40, -80])
    drawing.choose(eye, LIMITS)
    // Right over each copy.
    const over = (x: number, z: number): THREE.Camera => lookingFrom([x, 5, z], [x, 0, z], new THREE.PerspectiveCamera(30, 1, 0.1, 60))
    const cast = (x: number, z: number): number[][] => casting.map((mesh) => inShadowMap(mesh, over(x, z), () => drawnAt(mesh)))

    expect([cast(0, -10), cast(1, -40), cast(2, -80)]).toEqual([[[0], []], [[], [1]], [[], []]])
  })
})

it('each shadow map of a frame has its own copies, one light after another (issue #482)', () => {
  const { casting } = boxesAt([[0, 0], [100, 0], [50, 0]])
  const over = (x: number): THREE.Camera => lookingFrom([x, 10, 0], [x, 0, 0], new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 20))

  const maps = [0, 100, 50, 75, 0].map((x) => {
    const before = casting.instanceMatrix.version
    return { at: inShadowMap(casting, over(x), () => drawnAt(casting)), uploads: casting.instanceMatrix.version - before }
  })

  expect(maps).toEqual([{ at: [0], uploads: 1 }, { at: [100], uploads: 1 }, { at: [50], uploads: 1 }, { at: [], uploads: 0 }, { at: [0], uploads: 1 }])
})
