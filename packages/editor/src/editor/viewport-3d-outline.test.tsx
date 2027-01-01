// @vitest-environment happy-dom
import { cleanup } from '@testing-library/react'
import { Model, THREE, type Game, type SceneJson } from '@waica/engine'
import { color } from 'three/tsl'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

import { fakeRendering, lastFakeRenderer, resetFakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { installViewportHost, liveGame, mountViewport, removeViewportHost, tickViewport as tick } from './test-viewport'
import { maskDraws, modelMesh } from './test-viewport-3d-outline'

const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 6, 12], target: [0, 0, 0] },
  entities: [
    { name: 'Crate', position: [-3, 1, 0], components: [{ type: 'Model' }] },
    { name: 'Barrel', position: [3, 1, 0], components: [{ type: 'Model', props: { shape: 'sphere' } }] },
  ],
}

beforeEach(() => {
  resetFakeRendering()
  installViewportHost()
})
afterEach(removeViewportHost)

async function mount(overrides: Parameters<typeof mountViewport>[0] = {}) {
  const mounted = mountViewport({ scene: SCENE, registry: { components: { Model } }, ...overrides })
  await tick()
  return { mounted, game: liveGame(mounted) }
}

function lastOutline(game: Game) {
  const [mask, composite] = fakeRendering.draws.slice(-2)
  expect(mask).toMatchObject({ scene: game.scene, autoClear: true, background: null })
  const { target } = defined(mask)
  const { scene } = defined(composite)
  if (!(target instanceof THREE.RenderTarget) || !(scene instanceof THREE.Scene)) throw new Error('expected the mask and composite')
  expect(composite).toMatchObject({ target: null, autoClear: false })
  const mesh = scene.getObjectByName('waica:editor-outline')
  if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.NodeMaterial)) throw new Error('expected an outline triangle')
  const geometry: unknown = mesh.geometry
  if (!(geometry instanceof THREE.BufferGeometry)) throw new Error('expected outline geometry')
  return { target, geometry, material: mesh.material }
}

it.each([false, true])('composites one two-logical-pixel outline over the finished frame (post=%s)', async (post) => {
  vi.stubGlobal('devicePixelRatio', 2)
  const scene: SceneJson = { ...SCENE, render: { ...SCENE.render, ...(post ? { post: { exposure: 2 } } : {}) } }
  const { mounted, game } = await mount({ scene })
  // An edit view normally fills the canvas. Exercise a smaller effective viewport without changing the drawing buffer.
  lastFakeRenderer().setViewport(0, 75, 800, 450)
  mounted.rerender({ selected: 'Crate', multiSelected: ['Crate', 'Barrel'] })
  await tick()
  const { target, material } = lastOutline(game)
  expect(fakeRendering.draws.slice(post ? -4 : -3, -2).map((draw) => draw.target === null)).toEqual(post ? [false, true] : [true])
  expect([target.width, target.height]).toEqual([1600, 900])
  let pixel: unknown
  material.outputNode?.traverse((node) => {
    if (node instanceof THREE.UniformNode && node.name === 'editorOutlineLogicalPixel') pixel = node.value
  })
  expect(pixel).toEqual(new THREE.Vector2(2 / 1600, 2 / 900))
  expect(fakeRendering.renderTargets).toHaveLength(post ? 2 : 1)
})

it('clears only the mask to zero each frame, regardless of the background and clear color', async () => {
  const { mounted, game } = await mount({ selected: 'Crate' })
  const renderer = lastFakeRenderer()
  const background = new THREE.Color(0x7799dd)
  game.scene.background = background
  const before = new THREE.Color(0xaa3322)
  renderer.setClearColor(before, 0.8)
  renderer.autoClearColor = false
  const rendered = maskDraws(game)
  const feed = fakeRendering.onRender
  const clear = vi.fn()
  fakeRendering.onRender = (scene, camera) => {
    if (renderer.getRenderObjectFunction()) {
      expect(game.scene.backgroundNode).toBeNull()
      clear(renderer.clearColor, renderer.getClearAlpha(), renderer.autoClearColor)
    }
    feed?.(scene, camera)
  }
  await tick()
  const first = lastOutline(game)
  const sky = color(0xaaaabb)
  game.scene.backgroundNode = sky
  mounted.rerender({ selected: 'Barrel' })
  await tick()
  expect(lastOutline(game).target).toBe(first.target)
  expect(clear.mock.calls).toEqual([[0, 0, true], [0, 0, true]])
  expect(rendered.mock.calls.map(([object]) => object)).toEqual([modelMesh(game, 'Crate'), modelMesh(game, 'Barrel')])
  expect(game.scene.background).toBe(background)
  expect(game.scene.backgroundNode).toBe(sky)
  expect(renderer.clearColor).toEqual(before)
  expect(renderer.getClearAlpha()).toBe(0.8)
  expect(renderer.autoClearColor).toBe(false)
  expect(renderer.autoClear).toBe(true)
  expect(renderer.getRenderObjectFunction()).toBeNull()
})

it.each([false, true])('allocates nothing without selection and releases all outline resources (close=%s)', async (close) => {
  const { mounted, game } = await mount()
  expect(game.drawEditOverlay).toBeNull()
  expect(fakeRendering.renderTargets).toHaveLength(0)
  mounted.rerender({ selected: 'Crate' })
  const drawn = maskDraws(game)
  await tick()
  const { target, geometry, material } = lastOutline(game)
  const coverage = defined(drawn.mock.calls[0])[4]
  if (!(coverage instanceof THREE.Material)) throw new Error('expected a mask material')
  const disposals = [target, geometry, material, coverage].map((resource) => vi.spyOn(resource, 'dispose'))
  if (close) cleanup()
  else {
    mounted.rerender({ selected: null })
    await tick()
    expect(fakeRendering.draws.at(-1)?.scene).toBe(game.scene)
  }
  expect(game.drawEditOverlay).toBeNull()
  for (const disposed of disposals) expect(disposed).toHaveBeenCalledOnce()
})

it('never allocates an outline for a selection in a 2D view', async () => {
  const { game } = await mount({ scene: { waicaScene: 3, entities: [{ name: 'Marker' }] }, selected: 'Marker' })
  expect(game.drawEditOverlay).toBeNull()
  expect(fakeRendering.renderTargets).toHaveLength(0)
})
