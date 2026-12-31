// @vitest-environment happy-dom
import type ThreeSSAONode from 'three/addons/tsl/display/SSAONode.js'
import * as THREE from 'three/webgpu'
import { beforeEach, expect, it, vi } from 'vitest'

/** Every SSAONode built since the test began. */
const built = vi.hoisted(() => ({ nodes: [] as unknown[] }))

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)
// three's own node, only watched: the fake renderer never draws it.
vi.mock('three/addons/tsl/display/SSAONode.js', async (importOriginal) => {
  const { default: Actual } = await importOriginal<{ default: typeof ThreeSSAONode }>()
  class WatchedSSAONode extends Actual {
    constructor(...args: ConstructorParameters<typeof ThreeSSAONode>) {
      super(...args)
      built.nodes.push(this)
    }
  }
  return { default: WatchedSSAONode }
})

import SSAONode from 'three/addons/tsl/display/SSAONode.js'
import { FakeTextureBackend } from './assets/test-helpers.js'
import { isFrameQuad } from './frame-quad.js'
import { Game } from './game.js'
import type { GameResolution } from './game-options.js'
import { setEmissive } from './render-layers.js'
import { AMBIENT_OCCLUSION_DEFAULTS } from './scene-render-options.js'
import { loadScene, type SceneJson, type ScenePostJson } from './scene.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { REGISTRY, renderFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

useSpriteBatchTestEnvironment()

beforeEach(() => {
  built.nodes.length = 0
})

function occludedScene(post?: ScenePostJson): SceneJson {
  return { waicaScene: 3, render: { space: '3d', ...(post ? { post } : {}) }, entities: [] }
}

async function gameWith(post?: ScenePostJson, resolution?: GameResolution): Promise<Game> {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, textures: new FakeTextureBackend(), resolution })
  await game.ready()
  loadScene(game, occludedScene(post), REGISTRY)
  return game
}

type DrawObject = ((...draw: unknown[]) => void) | null

/** One render of a frame as three would find the renderer and the scene. */
interface SeenRender {
  target: THREE.RenderTarget | null
  quad: boolean
  /** Whether the renderer's hook over the ambient light is on. */
  shaded: boolean
  layers: number | null
  override: THREE.Material | null
  drawObject: DrawObject
}

/** Every render of one frame, in order. */
function framesOf(game: Game): SeenRender[] {
  const renderer = lastFakeRenderer()
  const seen: SeenRender[] = []
  fakeRendering.onRender = (scene, { layers }) => {
    seen.push({
      target: renderer.renderTarget as THREE.RenderTarget | null,
      quad: isFrameQuad(scene),
      shaded: 'getAO' in renderer.contextNode.value,
      layers: layers?.mask ?? null,
      override: game.scene.overrideMaterial,
      drawObject: renderer.renderObjectFunction,
    })
  }
  renderFrame(game)
  fakeRendering.onRender = null
  return seen
}

/** The renders of a frame in short: where each one goes and whether the scene is shaded in it. */
const summary = (renders: SeenRender[]): string[] =>
  renders.map(({ target, quad, shaded }) => `${quad ? 'quad' : 'scene'} to ${target ? 'a target' : 'the canvas'}${shaded ? ', shaded' : ''}`)

const OFF = ['scene to the canvas']
const ON = ['scene to a target', 'quad to a target', 'scene to the canvas, shaded']

/** The one occlusion built so far. */
function onlyOcclusion(): SSAONode {
  const [node] = built.nodes
  if (built.nodes.length !== 1 || !(node instanceof SSAONode)) throw new Error(`expected one SSAONode, got ${built.nodes.length}`)
  return node
}

const valuesOf = ({ intensity, radius }: SSAONode): Record<string, number> => ({ intensity: intensity.value, radius: radius.value })

it.each([
  { scene: 'without the block', post: undefined },
  { scene: 'with an intensity of 0', post: { ambientOcclusion: { intensity: 0 } } },
  { scene: 'with a radius of 0', post: { ambientOcclusion: { radius: 0 } } },
])('a 3D scene $scene draws once, straight to the canvas, and builds nothing (issue #451)', async ({ post }) => {
  const game = await gameWith(post)
  for (let frame = 0; frame < 3; frame += 1) expect(summary(framesOf(game))).toEqual(OFF)
  expect(built.nodes).toHaveLength(0)
  expect(fakeRendering.renderTargets).toEqual([])
  game.dispose()
})

it('a scene that declares the block computes it before drawing itself, still straight to the canvas, and leaves the renderer as it was', async () => {
  const game = await gameWith({ ambientOcclusion: {} })
  const renderer = lastFakeRenderer()
  const own = renderer.contextNode
  expect(summary(framesOf(game))).toEqual(ON)
  expect(valuesOf(onlyOcclusion())).toEqual(AMBIENT_OCCLUSION_DEFAULTS)
  expect(renderer.contextNode).toBe(own)
  expect(renderer).toMatchObject({ renderTarget: null, renderObjectFunction: null })
  expect(game.scene.overrideMaterial).toBeNull()
  game.dispose()
})

it('computes it before the scene goes into the target of another Post Effect, which draws last and unshaded', async () => {
  const game = await gameWith({ hdr: true, ambientOcclusion: {} })
  const renders = framesOf(game)
  expect(summary(renders)).toEqual([...ON.slice(0, 2), 'scene to a target, shaded', 'quad to the canvas'])
  expect(renders[2]?.target?.texture.type).toBe(THREE.HalfFloatType)
  expect(new Set(renders.map(({ target }) => target)).size).toBe(4)
  game.dispose()
})

it('turned on live is built once, and off again, by null, a 0 or another scene, computes and shades nothing', async () => {
  const game = await gameWith()
  expect(summary(framesOf(game))).toEqual(OFF)
  const offs = [
    () => { game.post.ambientOcclusion = null },
    () => { game.post.ambientOcclusion = { intensity: 0 } },
    () => { game.post.ambientOcclusion = { radius: 0 } },
    () => { loadScene(game, occludedScene(), REGISTRY) },
  ]
  for (const turnOff of offs) {
    game.post.ambientOcclusion = { ...AMBIENT_OCCLUSION_DEFAULTS }
    expect(summary(framesOf(game))).toEqual(ON)
    turnOff()
    expect(summary(framesOf(game))).toEqual(OFF)
  }
  expect(built.nodes).toHaveLength(1)
  game.dispose()
})

it('takes the intensity and the radius, in world units, as they are at each frame, and reads nothing else that moves', async () => {
  const game = await gameWith({ ambientOcclusion: {} })
  framesOf(game)
  const node = onlyOcclusion()
  const fixed = (): number[] => [node.samples.value, node.bias.value, node.blurSharpness.value]
  const before = fixed()
  game.post.ambientOcclusion = { intensity: 0.5, radius: 3 }
  framesOf(game)
  expect(valuesOf(node)).toEqual({ intensity: 0.5, radius: 3 })
  framesOf(game)
  // The pattern of its samples is three's, fixed on the screen: nothing of it follows the time or the frame.
  expect(fixed()).toEqual(before)
  game.dispose()
})

it('at the strongest intensity the factor stays between 0 and 1: its target holds nothing outside them', async () => {
  const game = await gameWith({ ambientOcclusion: { intensity: 2 } })
  framesOf(game)
  const node = onlyOcclusion()
  expect(node.intensity.value).toBe(2)
  expect(node.getTextureNode().value).toMatchObject({ format: THREE.RedFormat, type: THREE.UnsignedByteType })
  game.dispose()
})

it.each([
  { drawn: 'the canvas', post: {}, resolution: undefined, sized: [320, 180] },
  // 200 by 100 fills 640 by 320 of the 640 by 360 canvas.
  { drawn: 'the letterbox a fixed resolution is drawn in', post: {}, resolution: { width: 200, height: 100 }, sized: [320, 160] },
  { drawn: 'the target another Post Effect has under a fixed resolution', post: { exposure: 2 }, resolution: { width: 200, height: 100 }, sized: [100, 50] },
] as const)('computes at half the size of $drawn', async ({ post, resolution, sized }) => {
  const game = await gameWith({ ...post, ambientOcclusion: {} }, resolution)
  const [surfaces, shaded] = framesOf(game)
  for (const render of [surfaces, shaded]) expect([render?.target?.width, render?.target?.height]).toEqual(sized)
  const node = onlyOcclusion()
  // three hands it the size of the canvas before each draw.
  node.setSize(1600, 300)
  expect(node.resolution.toArray()).toEqual(sized)
  game.dispose()
})

it('is computed on every draw of the engine, the first and those of one browser frame included', async () => {
  const game = await gameWith({ ambientOcclusion: {} })
  framesOf(game)
  const node = onlyOcclusion()
  const updateBefore = vi.spyOn(node, 'updateBefore').mockReturnValue(undefined)
  // frameId only moves with the browser's own frames: here none came yet.
  const clock = new THREE.NodeFrame()
  for (const renderId of [1, 1, 4, 9]) {
    clock.renderId = renderId
    clock.updateBeforeNode(node)
  }
  expect(updateBefore).toHaveBeenCalledTimes(3)
  game.dispose()
})

it('reads the lens of whatever camera draws the frame', async () => {
  const game = await gameWith({ ambientOcclusion: {} })
  framesOf(game)
  const { _camera: lens } = onlyOcclusion() as unknown as { _camera: THREE.PerspectiveCamera }
  const view = new THREE.PerspectiveCamera(30, 2, 0.5, 70)
  game.cameraRig.setViewCamera(view)
  framesOf(game)
  expect([lens.near, lens.far]).toEqual([0.5, 70])
  expect(lens.projectionMatrix.equals(view.projectionMatrix)).toBe(true)
  expect(lens.projectionMatrixInverse.equals(view.projectionMatrixInverse)).toBe(true)
  game.dispose()
})

/** Gives `objects` to the first render of a frame as three does, one by one, and returns the ones it draws. */
function drawnSurfaces(game: Game, objects: THREE.Object3D[]): THREE.Object3D[] {
  const drawn = vi.spyOn(lastFakeRenderer(), 'renderObject')
  const drawObject = defined(framesOf(game)[0]?.drawObject, 'the draw function of the surfaces')
  for (const object of objects) {
    const { geometry, material } = object as THREE.Mesh
    drawObject(object, game.scene, game.camera, geometry, material, null, null, null)
  }
  return (drawn.mock.calls as unknown[][]).map(([object]) => object as THREE.Object3D)
}

const meshOf = (material: THREE.Material): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(), material)

it('only opaque surfaces that write their depth cast it: not glass, particles, lines or sprites', async () => {
  const game = await gameWith({ ambientOcclusion: {} })
  const wall = meshOf(new THREE.MeshStandardMaterial())
  const unlit = meshOf(new THREE.MeshBasicMaterial())
  const drawn = drawnSurfaces(game, [
    wall,
    unlit,
    meshOf(new THREE.MeshStandardMaterial({ transparent: true })),
    meshOf(new THREE.MeshStandardMaterial({ depthWrite: false })),
    meshOf(new THREE.MeshPhysicalMaterial({ transmission: 0.5 })),
    new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial()),
    new THREE.Sprite(new THREE.SpriteMaterial({ transparent: false })),
  ])
  expect(drawn).toEqual([wall, unlit])
  game.dispose()
})

it('takes no sky for a surface: the background three draws in that pass too writes no depth (issue #481)', async () => {
  const game = await gameWith({ ambientOcclusion: {} })
  game.lighting.sky = { image: '/night.png' }
  framesOf(game)
  await game.assets.ready()
  framesOf(game)
  expect(game.scene.backgroundNode).toBeTruthy()
  // As three's own Background builds the sphere it adds to every render of a scene with a backgroundNode.
  const background = Object.assign(new THREE.NodeMaterial(), { side: THREE.BackSide, depthTest: false, depthWrite: false, allowOverride: false, fog: false, lights: false })
  expect(drawnSurfaces(game, [meshOf(background)])).toEqual([])
  game.dispose()
})

it('sees every layer the camera sees, the Emissive one included, and draws no shadow map', async () => {
  const game = await gameWith({ ambientOcclusion: {} })
  const [surfaces] = framesOf(game)
  expect(surfaces?.layers).toBe(game.camera.layers.mask)
  const lamp = meshOf(new THREE.MeshStandardMaterial())
  setEmissive(lamp, true)
  expect(game.camera.layers.test(lamp.layers)).toBe(true)
  // Only a material with lights makes three draw their shadow maps.
  expect(surfaces?.override).toMatchObject({ isNodeMaterial: true, lights: false })
  game.dispose()
})

it('draws each surface with the sides and the cutout of its own material', async () => {
  const game = await gameWith({ ambientOcclusion: {} })
  const map = new THREE.Texture()
  const surface = defined(framesOf(game)[0]?.override as THREE.NodeMaterial | null, 'the material of the surfaces')
  const seen: { side: THREE.Side; colorNode: unknown }[] = []
  vi.spyOn(lastFakeRenderer(), 'renderObject').mockImplementation(() => seen.push({ side: surface.side, colorNode: surface.colorNode }))
  const leaf = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide })
  const drawObject = defined(framesOf(game)[0]?.drawObject, 'the draw function of the surfaces')
  for (const material of [new THREE.MeshStandardMaterial({ map }), leaf, leaf.clone()]) {
    drawObject(meshOf(material), game.scene, game.camera, null, material, null, null, null)
  }
  expect(seen.map(({ side }) => side)).toEqual([THREE.FrontSide, THREE.DoubleSide, THREE.DoubleSide])
  const [whole, cutout, same] = seen.map(({ colorNode }) => colorNode)
  expect(cutout).not.toBe(whole)
  // One node per texture, or three would build the shader again for each material.
  expect(same).toBe(cutout)
  game.dispose()
})

it('game.dispose() disposes its targets and the occlusion once', async () => {
  const game = await gameWith({ ambientOcclusion: {} })
  const targets = framesOf(game).flatMap(({ target }) => (target ? [target] : []))
  const disposed: unknown[] = []
  for (const target of targets) target.addEventListener('dispose', () => disposed.push(target))
  const dispose = vi.spyOn(onlyOcclusion(), 'dispose')
  game.dispose()
  expect(disposed).toEqual(targets)
  expect(targets).toHaveLength(2)
  expect(dispose).toHaveBeenCalledTimes(1)
})
