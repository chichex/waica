// @vitest-environment happy-dom
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { GltfModelBackend, Model, THREE, type Game, type SceneEntityJson, type SceneJson } from '@waica/engine'
import { boxMesh, ShapedModels } from '../../../engine/src/physics-3d/test-model-collider'
import { defined } from '../../../engine/src/test-support'
import { installViewportHost, liveGame, mountViewport, mouseAt, removeViewportHost, tickViewport, type ViewportProps } from './test-viewport'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

beforeEach(installViewportHost)
afterEach(removeViewportHost)

const box = (name: string, position: [number, number, number], size: number): SceneEntityJson => ({ name, position, components: [{ type: 'Model', props: { shape: 'box', size } }] })
const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 0, 10], target: [0, 0, 0], near: 1, far: 25, fov: 60 },
  entities: [box('Front', [-2, 0, 2], 2), box('Hidden', [-3, 0, -2], 1), { name: 'Icon', position: [1, 0, 0] },
    { name: 'Outside', position: [5, 0, 0] }, { name: 'Behind', position: [0, 0, 12] },
    { name: 'Near', position: [0, 0, 9.5] }, { name: 'Far', position: [0, 0, -30] }],
}
const marquee = () => document.querySelector<HTMLElement>('.ed-marquee')
const pixel = (clientX: number, clientY: number, shiftKey = false): PointerEventInit => ({ clientX, clientY, shiftKey, pointerId: 1, button: 0, pointerType: 'mouse' })

async function setup(overrides: Partial<ViewportProps> = {}) {
  const events = { onSelect: vi.fn(), onRangeSelect: vi.fn(), onToggleSelect: vi.fn() }
  const mounted = mountViewport({ scene: SCENE, registry: { components: { Model } }, ...events, ...overrides })
  await tickViewport()
  return { mounted, game: liveGame(mounted), ...events }
}

function drawMarquee(canvas: HTMLCanvasElement, from: PointerEventInit, to: PointerEventInit): void {
  fireEvent.pointerDown(canvas, from)
  fireEvent.pointerMove(canvas, to)
  fireEvent.pointerUp(canvas, to)
}

it('replaces selection by centre, including a model that crosses the edge, an occluded model and an icon', async () => {
  const { mounted, game, onSelect, onRangeSelect } = await setup({ selected: 'Outside' })
  const edge = mouseAt(game, [-3, 0, 2])
  expect(edge.clientX).toBeLessThan(264) // Front sticks out; the nearer box also hides Hidden.
  fireEvent.pointerDown(mounted.canvas, pixel(264, 220))
  fireEvent.pointerMove(mounted.canvas, pixel(480, 320))
  expect(marquee()?.style.left).toBe('264px')
  expect(marquee()?.style.height).toBe('100px')
  expect(onSelect).not.toHaveBeenCalled()
  fireEvent.pointerUp(mounted.canvas, pixel(480, 320))
  // No centres outside the draw range, including the one behind the camera.
  expect(onRangeSelect).toHaveBeenCalledExactlyOnceWith(['Front', 'Hidden', 'Icon'])
  expect(marquee()).toBeNull()
})

function drawAround(canvas: HTMLCanvasElement, game: Game, centre: [number, number, number]): void {
  const { clientX, clientY } = mouseAt(game, centre)
  drawMarquee(canvas, pixel(clientX - 16, clientY - 16), pixel(clientX + 16, clientY + 16))
}

it('picks the centre of the drawn lighter version, not the hidden original', async () => {
  const files = new ShapedModels({
    '/original.glb': () => [boxMesh([0.2, 0.2, 0.2], [-3, 0, 0])],
    '/lighter.glb': () => [boxMesh([0.2, 0.2, 0.2], [3, 0, 0])],
  })
  vi.spyOn(GltfModelBackend.prototype, 'load').mockImplementation((url) => files.load(url))
  const props = { src: '/original.glb', lighter: [{ src: '/lighter.glb', from: 5 }] }
  const scene: SceneJson = { ...SCENE, entities: [{ name: 'Tree', components: [{ type: 'Model', props }] }] }
  const { mounted, game, onRangeSelect, onSelect } = await setup({ scene })
  await game.assets.ready()
  await tickViewport()
  expect(game.find('Tree')?.get(Model)?.drawnVersion).toBe(1)
  drawAround(mounted.canvas, game, [-3, 0, 0])
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(null)
  drawAround(mounted.canvas, game, [3, 0, 0])
  expect(onRangeSelect).toHaveBeenCalledExactlyOnceWith(['Tree'])
})

/** Every vertex of this small skin follows one bone. */
function puppet(root: THREE.Object3D) {
  const geometry = new THREE.BoxGeometry(0.2, 0.2, 0.2)
  const count = geometry.getAttribute('position').count
  const weights = new Float32Array(count * 4)
  for (let index = 0; index < count; index += 1) weights[index * 4] = 1
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4))
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial())
  const bone = new THREE.Bone()
  mesh.add(bone)
  root.clear().add(mesh)
  mesh.bind(new THREE.Skeleton([bone]))
  mesh.computeBoundingBox()
  return { mesh, bone }
}

it('uses the currently posed skin rather than its cached rest bounds', async () => {
  const scene: SceneJson = { ...SCENE, entities: [box('Puppet', [0, 0, 0], 1)] }
  const { mounted, game, onRangeSelect } = await setup({ scene })
  const { mesh, bone } = puppet(defined(game.find('Puppet')?.get(Model)?.root))
  const cached = mesh.boundingBox?.clone()
  bone.position.x = 3
  await tickViewport()
  drawAround(mounted.canvas, game, [3, 0, 0])
  expect(onRangeSelect).toHaveBeenCalledExactlyOnceWith(['Puppet'])
  expect(mesh.boundingBox).toEqual(cached)
})

it('still starts on empty space when only a Model beyond the far plane is under the press', async () => {
  const scene: SceneJson = { ...SCENE, entities: [box('Far', [0, 0, -30], 2), { name: 'Icon', position: [2, -1, 0] }] }
  const { mounted, onRangeSelect, onSelect } = await setup({ scene })
  drawMarquee(mounted.canvas, pixel(400, 300), pixel(540, 390))
  expect(onSelect).not.toHaveBeenCalled()
  expect(onRangeSelect).toHaveBeenCalledExactlyOnceWith(['Icon'])
})

it('toggles the enclosed entities together with Shift, leaving outside entities selected', async () => {
  const { mounted, onRangeSelect, onToggleSelect } = await setup({ selected: 'Front', multiSelected: ['Front', 'Outside'] })
  drawMarquee(mounted.canvas, pixel(480, 220, true), pixel(260, 320, true))
  expect(onRangeSelect).toHaveBeenCalledExactlyOnceWith(['Outside', 'Hidden', 'Icon'])
  expect(onToggleSelect).not.toHaveBeenCalled()
})

it('toggles one instance once when the root and prefab child centres are both inside', async () => {
  const scene: SceneJson = { ...SCENE, entities: [{ name: 'Knight', prefab: 'characters/knight' }] }
  const knight = box('Knight', [0, 0, 0], 2)
  const blade = box('Blade', [0, 2, 0], 1)
  const { mounted, onRangeSelect, onSelect } = await setup({ scene, selected: 'Knight', registry: {
    components: { Model }, prefabs: { 'characters/knight': { waicaPrefab: 1, type: 'character', components: knight.components ?? [], children: [{ ...blade, position: [0, 2, 0] }] } },
  } })
  drawMarquee(mounted.canvas, pixel(280, 100, true), pixel(500, 350, true))
  expect(onRangeSelect).not.toHaveBeenCalled()
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(null)
})

it('commits once when the captured pointer is released outside the canvas', async () => {
  const { mounted, onRangeSelect } = await setup()
  const capture = vi.spyOn(mounted.canvas, 'setPointerCapture')
  const end = pixel(-20, 320)
  fireEvent.pointerDown(mounted.canvas, pixel(700, 220))
  expect(capture).toHaveBeenCalledWith(1)
  fireEvent.pointerMove(mounted.canvas, pixel(20, 310))
  fireEvent.pointerUp(mounted.canvas, end)
  fireEvent.lostPointerCapture(mounted.canvas, end)
  expect(onRangeSelect).toHaveBeenCalledExactlyOnceWith(['Front', 'Hidden', 'Icon', 'Outside'])
  expect(marquee()).toBeNull()
})

it.each(['lostPointerCapture', 'pointerCancel'] as const)('cancels on %s without selecting', async (cancel) => {
  const { mounted, onSelect, onRangeSelect } = await setup()
  const end = pixel(260, 320)
  fireEvent.pointerDown(mounted.canvas, pixel(480, 220))
  fireEvent.pointerMove(mounted.canvas, end)
  expect(marquee()).not.toBeNull()
  fireEvent[cancel](mounted.canvas, end)
  fireEvent.pointerUp(mounted.canvas, end)
  expect(marquee()).toBeNull()
  expect(onRangeSelect).not.toHaveBeenCalled()
  expect(onSelect).not.toHaveBeenCalled()
})

it('cancels when leaving 3D edit mode and does not arm a marquee in Play', async () => {
  const { mounted, onSelect, onRangeSelect } = await setup()
  const start = pixel(480, 220)
  const end = pixel(260, 320)
  fireEvent.pointerDown(mounted.canvas, start)
  fireEvent.pointerMove(mounted.canvas, end)
  expect(marquee()).not.toBeNull()
  mounted.rerender({ mode: 'play' })
  expect(marquee()).toBeNull()
  fireEvent.pointerUp(mounted.canvas, end)
  drawMarquee(mounted.canvas, start, end)
  expect(marquee()).toBeNull()
  expect(onRangeSelect).not.toHaveBeenCalled()
  expect(onSelect).not.toHaveBeenCalled()
})

it('does not steal an entity press or an Alt orbit', async () => {
  const { mounted, game, onSelect, onRangeSelect } = await setup()
  drawMarquee(mounted.canvas, mouseAt(game, [-2, 0, 2]), pixel(530, 390))
  expect(onSelect).toHaveBeenCalledExactlyOnceWith('Front')
  const before = game.camera.position.clone()
  drawMarquee(mounted.canvas, { ...pixel(600, 220), altKey: true }, pixel(650, 310))
  expect(game.camera.position.distanceTo(before)).toBeGreaterThan(0.1)
  expect(onRangeSelect).not.toHaveBeenCalled()
  expect(marquee()).toBeNull()
})
