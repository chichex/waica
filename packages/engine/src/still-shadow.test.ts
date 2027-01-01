// @vitest-environment happy-dom
// The still shadows with three's own shadow nodes: what each frame asks of the renderer (ADR 0090).
import * as THREE from 'three/webgpu'
import { afterEach, expect, it } from 'vitest'
import { createRangedSpotShadow } from './spot-shadow.js'
import { STILL_AFTER, StillCasters } from './still-casters.js'
import { keepStillShadow } from './still-shadow.js'
import { FakeWebGPURenderer, resetFakeRendering } from './test-renderer.js'
import { drawShadowMap, opsByName, watchShadows, type ShadowOp } from './test-still-shadows.js'
import { defined } from './test-support.js'

afterEach(resetFakeRendering)

interface Room<L extends THREE.Light> {
  readonly scene: THREE.Scene
  readonly camera: THREE.PerspectiveCamera
  readonly light: L
  readonly node: THREE.ShadowNode
  readonly casters: StillCasters
  readonly renderer: FakeWebGPURenderer
  readonly ops: ShadowOp[]
  mesh(name: string): THREE.Object3D
  /** One frame of the engine: what was done to the maps in it. */
  frame(): string[]
  /** Draws the map as a render of the game's own does, outside the engine's frame. */
  draw(): string[]
}

function box(name: string, position: readonly [number, number, number]): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())
  mesh.name = name
  mesh.position.set(...position)
  mesh.castShadow = true
  return mesh
}

async function room<L extends THREE.Light>(light: L, node: THREE.ShadowNode, meshes: THREE.Mesh[]): Promise<Room<L>> {
  const renderer = new FakeWebGPURenderer({ canvas: document.createElement('canvas') })
  await renderer.init()
  const ops = watchShadows(renderer)
  const scene = new THREE.Scene()
  scene.add(light, ...meshes)
  const camera = new THREE.PerspectiveCamera()
  const casters = new StillCasters()
  keepStillShadow(node, casters)
  const draw = (): string[] => {
    ops.length = 0
    scene.updateMatrixWorld()
    drawShadowMap(node, { renderer, scene, camera })
    return opsByName(ops)
  }
  const frame = (): string[] => {
    casters.openFrame()
    const done = draw()
    casters.closeFrame()
    return done
  }
  return { scene, camera, light, node, casters, renderer, ops, mesh: (name) => defined(scene.getObjectByName(name), name), frame, draw }
}

/** A SpotLight that looks down at a wall and a hero. */
function spotRoom(names: readonly string[] = ['wall', 'hero']): Promise<Room<THREE.SpotLight>> {
  const light = new THREE.SpotLight()
  light.position.set(0, 6, 0)
  light.angle = Math.PI / 4
  const places: Record<string, [number, number, number]> = { wall: [1, 0, 0], hero: [-1, 0, 0] }
  return room(light, new THREE.ShadowNode(light, light.shadow), names.map((name) => box(name, places[name] ?? [0, 0, 0])))
}

const frames = (place: Room<THREE.Light>, count: number): string[][] => Array.from({ length: count }, () => place.frame())

/** Three frames with the hero on its way. */
function movingFrames(place: Room<THREE.Light>): string[][] {
  return [1, 2, 3].map(() => {
    place.mesh('hero').position.x += 0.1
    return place.frame()
  })
}

/**
 * Frames until everything counts as still and then, of what follows: the one that draws it so, one with nothing to do,
 * and three with the hero on its way.
 */
function walk(place: Room<THREE.Light>): string[][] {
  frames(place, STILL_AFTER)
  return [place.frame(), place.frame(), ...movingFrames(place)]
}

it('stops drawing a still wall, and draws what moves over a copy of it in every frame', async () => {
  const place = await spotRoom()

  expect(walk(place)).toEqual([
    ['draw:wall,hero'], [],
    ['draw:wall,hero'], ['draw:wall', 'copy', 'over:hero'], ['copy', 'over:hero'],
  ])
})

it('keeps the wall drawn while what moves does so in some frames alone, as the steps do on a fast screen', async () => {
  const place = await spotRoom()
  walk(place)

  const drawn = Array.from({ length: 3 * STILL_AFTER }, (_, frame) => {
    if (frame % 3 === 2) place.mesh('hero').position.x += 0.01
    return place.frame()
  })

  expect(drawn).toEqual(drawn.map(() => ['copy', 'over:hero']))
})

const LEAVES: [string, (hero: THREE.Object3D) => void][] = [
  ['is hidden', (hero) => { hero.visible = false }],
  ['is removed', (hero) => { hero.removeFromParent() }],
  ['goes out of view', (hero) => { hero.position.x = 100 }],
  ['casts no more', (hero) => { hero.castShadow = false }],
]

it.each(LEAVES)('leaves no shadow of what moved once it %s, with nothing else that changes', async (_name, leave) => {
  const place = await spotRoom()
  walk(place)

  leave(place.mesh('hero'))

  expect([place.frame(), place.frame()]).toEqual([['copy'], []])
})

it('clears a map that held nothing but what moved, once that is gone', async () => {
  const place = await spotRoom(['hero'])
  expect(walk(place).slice(2)).toEqual([['draw:hero'], ['draw:hero'], ['draw:hero']])

  place.mesh('hero').removeFromParent()

  expect([place.frame(), place.frame()]).toEqual([['draw:'], []])
})

it('draws the still map again with the wall in its new place', async () => {
  const place = await spotRoom()
  walk(place)
  place.mesh('hero').visible = false
  place.mesh('wall').position.x = 2
  expect(frames(place, STILL_AFTER + 2)).toEqual([...Array.from({ length: STILL_AFTER + 1 }, () => ['draw:wall']), []])
  place.mesh('hero').visible = true
  place.mesh('hero').position.x += 0.1

  expect(place.frame()).toEqual(['draw:wall', 'copy', 'over:hero'])
})

/** A PointLight between two walls, with another wall behind a hero. */
function pointRoom(): Promise<Room<THREE.PointLight>> {
  const light = new THREE.PointLight()
  const meshes = [box('east', [4, 0, 0]), box('west', [-4, 0, 0]), box('back', [0, 0, 6]), box('hero', [0, 0, 3])]
  return room(light, new THREE.PointShadowNode(light, light.shadow), meshes)
}

it('neither draws nor clears a face of a PointLight that sees nothing change', async () => {
  const place = await pointRoom()
  const first = place.frame()
  frames(place, STILL_AFTER - 1)
  const [second, third] = [place.frame(), place.frame()]
  const moving = movingFrames(place)

  expect(first.filter((op) => op === 'clear')).toHaveLength(6)
  // Only the three faces with something in view: the others held nothing and hold nothing.
  expect(second.filter((op) => op === 'clear')).toHaveLength(3)
  expect(third).toEqual([])
  expect(moving).toEqual([
    ['clear', 'over:back,hero'],
    ['clear', 'over:back', 'copy', 'over:hero'],
    ['copy', 'over:hero'],
  ])
})

it('draws a map once in a frame, however many cameras draw the scene in it', async () => {
  const place = await spotRoom()
  place.casters.openFrame()

  expect(place.draw()).toEqual(['draw:wall,hero'])
  expect(place.draw()).toEqual([])
})

it('draws the whole map for a render of the game\'s own, and again for the frame of the engine after it', async () => {
  const place = await spotRoom()
  walk(place)

  expect([place.draw(), place.draw()]).toEqual([['draw:wall,hero'], ['draw:wall,hero']])
  expect(place.frame()).toEqual(['draw:wall,hero'])
  place.mesh('hero').position.x += 0.1
  place.frame()
  place.mesh('hero').position.x += 0.1
  expect(place.frame()).toEqual(['copy', 'over:hero'])
})

it('frees the still map when the map changes size and when the node goes', async () => {
  const place = await spotRoom()
  walk(place)
  const stillMap = (): THREE.RenderTarget => {
    const copy = defined(place.ops.find((op) => op.kind === 'copy'), 'a copy')
    return defined((copy.from as THREE.DepthTexture).renderTarget, 'the still map')
  }
  let freed = 0
  const watch = (): void => { stillMap().addEventListener('dispose', () => { freed += 1 }) }
  watch()

  place.light.shadow.mapSize.set(256, 256)
  walk(place)
  expect([freed, stillMap().width]).toEqual([1, 256])
  watch()
  place.node.dispose()
  expect(freed).toBe(2)
})

it('draws the map again when only the cone of a SpotLight changes, or the layers of the camera', async () => {
  const place = await spotRoom()
  createRangedSpotShadow(place.light).sync(20)
  walk({ ...place, mesh: () => new THREE.Object3D() })

  place.light.angle = 0.5
  expect([place.frame(), place.frame()]).toEqual([['draw:wall,hero'], []])
  place.camera.layers.enable(2)
  expect([place.frame(), place.frame()]).toEqual([['draw:wall,hero'], []])
})

it.each([
  ['transmitted shadows are on', (place: Room<THREE.SpotLight>) => { Object.assign(place.renderer.shadowMap, { transmitted: true }) }],
  ['the scene has a render bundle', (place: Room<THREE.SpotLight>) => { place.scene.add(new THREE.BundleGroup()) }],
])('draws the whole map in every frame while %s', async (_name, turnOn) => {
  const place = await spotRoom()
  turnOn(place)

  expect([place.frame(), place.frame(), place.frame()]).toEqual(Array.from({ length: 3 }, () => ['draw:wall,hero']))
})

it('says so when three\'s node has no render of its own to keep', () => {
  expect(() => keepStillShadow(new THREE.Node() as unknown as THREE.ShadowNode, new StillCasters())).toThrow(/renderShadow/)
})
