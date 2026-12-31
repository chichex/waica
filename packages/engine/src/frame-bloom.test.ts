// @vitest-environment happy-dom
import type ThreeBloomNode from 'three/addons/tsl/display/BloomNode.js'
import * as THREE from 'three/webgpu'
import { beforeEach, expect, it, vi } from 'vitest'

/** Every BloomNode built since the test began. */
const built = vi.hoisted(() => ({ nodes: [] as unknown[] }))

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)
// three's own node, only watched: the fake renderer never draws it.
vi.mock('three/addons/tsl/display/BloomNode.js', async (importOriginal) => {
  const { default: Actual } = await importOriginal<{ default: typeof ThreeBloomNode }>()
  class WatchedBloomNode extends Actual {
    constructor(...args: ConstructorParameters<typeof ThreeBloomNode>) {
      super(...args)
      built.nodes.push(this)
    }
  }
  return { default: WatchedBloomNode }
})

import BloomNode from 'three/addons/tsl/display/BloomNode.js'
import { FrameBloom } from './frame-bloom.js'
import { isFrameQuad } from './frame-quad.js'
import type { Game } from './game.js'
import { BLOOM_DEFAULTS } from './scene-render-options.js'
import { loadScene, type SceneJson, type ScenePostJson } from './scene.js'
import { fakeRendering } from './test-renderer.js'
import { readyGame, REGISTRY, renderFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

useSpriteBatchTestEnvironment()

beforeEach(() => {
  built.nodes.length = 0
})

/** A 3D scene in high dynamic range, with `bloom` when given. */
function hdrScene(bloom?: ScenePostJson['bloom']): SceneJson {
  return { waicaScene: 3, render: { space: '3d', post: { hdr: true, ...(bloom ? { bloom } : {}) } }, entities: [] }
}

/** Draws one frame, which must be the scene into its target and one quad to the canvas; returns that quad's scene. */
function drawnQuad(game: Game): unknown {
  fakeRendering.draws.length = 0
  renderFrame(game)
  expect(fakeRendering.draws.map(({ target }) => target === null)).toEqual([false, true])
  const quad = defined(fakeRendering.draws[1]).scene
  expect(isFrameQuad(quad)).toBe(true)
  return quad
}

/** The one bloom built so far. */
function onlyBloom(): FrameBloom {
  const [bloom] = built.nodes
  if (built.nodes.length !== 1 || !(bloom instanceof FrameBloom)) throw new Error(`expected one bloom, got ${built.nodes.length}`)
  return bloom
}

/** What the shaders of the bloom read. */
const uniformsOf = ({ strength, radius, lightThreshold, threshold }: FrameBloom): Record<string, number> => ({
  intensity: strength.value, radius: radius.value, threshold: lightThreshold.value, luminanceThreshold: threshold.value,
})

it('a scene in high dynamic range without bloom builds no bloom and none of its targets (issue #442)', async () => {
  const game = await readyGame()
  loadScene(game, hdrScene(), REGISTRY)
  drawnQuad(game)
  drawnQuad(game)
  expect(built.nodes).toHaveLength(0)
  expect(fakeRendering.renderTargets).toHaveLength(1)
  game.dispose()
})

it('bloom turned on live is built once, and off again draws the quad of always', async () => {
  const game = await readyGame()
  loadScene(game, hdrScene(), REGISTRY)
  const plain = drawnQuad(game)
  game.post.bloom = {}
  const bloomed = drawnQuad(game)
  expect(bloomed === plain).toBe(false)
  expect(drawnQuad(game) === bloomed).toBe(true)
  game.post.bloom = null
  expect(drawnQuad(game) === plain).toBe(true)
  game.post.bloom = {}
  expect(drawnQuad(game) === bloomed).toBe(true)
  expect(built.nodes).toHaveLength(1)
  game.dispose()
})

it('every draw takes the bloom as it is then: changed live, or of the next scene', async () => {
  const game = await readyGame()
  loadScene(game, hdrScene({}), REGISTRY)
  drawnQuad(game)
  expect(uniformsOf(onlyBloom())).toEqual({ ...BLOOM_DEFAULTS, luminanceThreshold: 0 })
  game.post.bloom = { intensity: 2, radius: 0.25, threshold: 3 }
  drawnQuad(game)
  expect(uniformsOf(onlyBloom())).toEqual({ intensity: 2, radius: 0.25, threshold: 3, luminanceThreshold: 0 })
  loadScene(game, hdrScene({ intensity: 1, radius: 1, threshold: 0 }), REGISTRY)
  drawnQuad(game)
  expect(uniformsOf(onlyBloom())).toEqual({ intensity: 1, radius: 1, threshold: 0, luminanceThreshold: 0 })
  game.dispose()
})

it('game.dispose() disposes the bloom once', async () => {
  const game = await readyGame()
  loadScene(game, hdrScene({}), REGISTRY)
  drawnQuad(game)
  const dispose = vi.spyOn(onlyBloom(), 'dispose')
  game.dispose()
  expect(dispose).toHaveBeenCalledTimes(1)
})

it.each([
  { frame: [640, 360], sized: [640, 360] },
  // Halved five times, a smaller side would leave a target without pixels.
  { frame: [10, 100], sized: [32, 100] },
] as const)('sizes the bloom of a $frame frame by the frame, never by the canvas three measures', ({ frame, sized }) => {
  const setSize = vi.spyOn(BloomNode.prototype, 'setSize').mockImplementation(() => {})
  const bloom: BloomNode = new FrameBloom(new THREE.RenderTarget(...frame))
  bloom.setSize(1600, 300)
  expect(setSize.mock.calls).toEqual([sized])
})

it('is drawn on every draw of the engine, the first and those of one browser frame included', () => {
  const bloom = new FrameBloom(new THREE.RenderTarget(64, 64))
  const updateBefore = vi.spyOn(bloom, 'updateBefore').mockReturnValue(undefined)
  // frameId only moves with the browser's own frames: here none came yet.
  const clock = new THREE.NodeFrame()
  for (const renderId of [1, 1, 4, 9]) {
    clock.renderId = renderId
    clock.updateBeforeNode(bloom)
  }
  expect(updateBefore).toHaveBeenCalledTimes(3)
})

it('leaves out the widest blur, which would veil a whole small frame', () => {
  const { bloomTintColors } = new FrameBloom(new THREE.RenderTarget(64, 64))
  expect(bloomTintColors.map((tint) => tint.toArray())).toEqual([[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [0, 0, 0]])
})
