// @vitest-environment happy-dom
// The copies of a Model in a still shadow (ADR 0090): every map writes their instance buffer, and they stand still all the same.
import * as THREE from 'three/webgpu'
import { afterEach, expect, it } from 'vitest'
import { CopiesDrawing } from './model-copies-mesh.js'
import { readModelCopies } from './model-copies.js'
import { STILL_AFTER, StillCasters } from './still-casters.js'
import { keepStillShadow } from './still-shadow.js'
import { FakeWebGPURenderer, resetFakeRendering } from './test-renderer.js'
import { drawShadowMap, watchShadows, type ShadowOp } from './test-still-shadows.js'

afterEach(resetFakeRendering)

const placesAt = (xs: readonly number[]) => readModelCopies(xs.map((x) => ({ position: [x, 0, 0] }))).places

const boxOf = (size: number): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(size, size, size), new THREE.MeshStandardMaterial())

interface Grove {
  readonly drawing: CopiesDrawing
  /** One frame of the engine: what was done to the maps in it. */
  frame(): ShadowOp[]
}

/** Copies in a row under two SpotLights, each of which sees one end of it. */
async function grove(): Promise<Grove> {
  const renderer = new FakeWebGPURenderer({ canvas: document.createElement('canvas') })
  await renderer.init()
  const ops = watchShadows(renderer)
  const scene = new THREE.Scene()
  const root = new THREE.Group()
  scene.add(root)
  const drawing = new CopiesDrawing(root, { cast: true, receive: true })
  drawing.place(placesAt([-4, 0, 4]))
  drawing.draw(boxOf(1))
  const casters = new StillCasters()
  const nodes = [-4, 4].map((x) => {
    const light = new THREE.SpotLight()
    light.position.set(x, 5, 0)
    light.target.position.set(x, 0, 0)
    light.angle = Math.PI / 6
    scene.add(light, light.target)
    const node = new THREE.ShadowNode(light, light.shadow)
    keepStillShadow(node, casters)
    return node
  })
  const camera = new THREE.PerspectiveCamera()
  const frame = (): ShadowOp[] => {
    ops.length = 0
    scene.updateMatrixWorld()
    casters.openFrame()
    for (const node of nodes) drawShadowMap(node, { renderer, scene, camera })
    casters.closeFrame()
    return [...ops]
  }
  return { drawing, frame }
}

const drawsIn = (ops: readonly ShadowOp[]): number => ops.filter((op) => op.kind === 'draw').length

/** Renders until what does not change counts as still, and then finds nothing left to draw. */
function settle(place: Grove): void {
  for (let count = 0; count <= STILL_AFTER; count += 1) place.frame()
  expect([place.frame(), place.frame()]).toEqual([[], []])
}

async function settled(): Promise<Grove> {
  const place = await grove()
  expect([drawsIn(place.frame()), drawsIn(place.frame())]).toEqual([2, 2])
  settle(place)
  return place
}

it('stop being drawn, though each map fills their buffer with the copies it sees', async () => {
  await settled()
})

it('are drawn again when a place changes', async () => {
  const place = await settled()

  place.drawing.place(placesAt([-4, 0, 3]))

  expect(drawsIn(place.frame())).toBe(2)
})

const LIMITS = { starts: [10], end: Infinity }

it('are drawn again when a copy chooses another version', async () => {
  const place = await grove()
  place.drawing.draw(boxOf(0.5), 1)
  place.drawing.choose(new THREE.Vector3(), LIMITS)
  settle(place)
  place.drawing.choose(new THREE.Vector3(), LIMITS)
  expect(place.frame()).toEqual([])

  place.drawing.choose(new THREE.Vector3(0, 0, 40), LIMITS)

  expect(drawsIn(place.frame())).toBe(2)
})

it('are drawn again when the file of the lighter version that a copy chose arrives', async () => {
  const place = await grove()
  place.drawing.choose(new THREE.Vector3(0, 0, 40), LIMITS)
  settle(place)

  place.drawing.draw(boxOf(0.5), 1)

  expect(drawsIn(place.frame())).toBe(2)
  settle(place)
})
