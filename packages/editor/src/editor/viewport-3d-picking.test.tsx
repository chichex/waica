// @vitest-environment happy-dom
import { act, fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { GltfModelBackend, Model, PointLight, Sun, THREE, type Game, type PrefabJson, type SceneJson, type SceneRegistry } from '@waica/engine'
import { positionLocal, vec3 } from 'three/tsl'
import { gray16, groundEntity } from '../../../engine/src/assets/test-heightmap'
import { boxFile, ShapedModels } from '../../../engine/src/physics-3d/test-model-collider'
import { beforeRender, copyMeshes } from '../../../engine/src/test-model-copies'
import { fakeRendering, resetFakeRendering } from '../../../engine/src/test-renderer'
import { heldFiles, RIG_URL, rigBytes, serveRig } from '../../../engine/src/test-rig'
import { defined } from '../../../engine/src/test-support'
import { installEditorDevHook } from '../dev-hook'
import { installViewportHost, liveGame, mountViewport, removeViewportHost, type MountedViewport } from './test-viewport'
import { selectionBounds } from './viewport-3d-overlays'
import { maskDraws, modelMesh } from './test-viewport-3d-outline'

const REGISTRY_3D: SceneRegistry = { components: { Model, Sun, PointLight } }

const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 6, 12], target: [0, 0, 0], fov: 50 },
  entities: [
    { name: 'Crate', position: [-3, 1, 0], components: [{ type: 'Model', props: { shape: 'box', size: 2 } }] },
    { name: 'Barrel', position: [3, 1, 0], components: [{ type: 'Model', props: { shape: 'box', size: 2 } }] },
    { name: 'Lamp', position: [0, 3, -4], components: [{ type: 'PointLight', props: { distance: 6 } }] },
    { name: 'Daylight', position: [5, 4, -6], components: [{ type: 'Sun' }] },
    { name: 'Marker', position: [-6, 0, 4] },
  ],
}

beforeEach(() => {
  resetFakeRendering()
  installViewportHost()
})
afterEach(removeViewportHost)

const liveLoop = (): ((time: number) => void) | null | undefined =>
  fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop

async function tick(): Promise<void> {
  await act(async () => {
    await vi.waitFor(
      () => {
        if (!liveLoop()) throw new Error('the Viewport started no Game loop')
      },
      { timeout: 5_000 },
    )
  })
  const loop = liveLoop()
  if (!loop) throw new Error('the Viewport started no Game loop')
  act(() => loop(16))
}

const callbacks = () => ({ onSelect: vi.fn(), onToggleSelect: vi.fn(), onSelectCamera: vi.fn(), onRangeSelect: vi.fn() })

async function mount(overrides: Parameters<typeof mountViewport>[0] = {}) {
  const spies = callbacks()
  const mounted = mountViewport({ scene: SCENE, registry: REGISTRY_3D, showCamera: true, ...spies, ...overrides })
  await tick()
  return { mounted, game: liveGame(mounted), ...spies }
}

/** A left click (or another button) on the mounted viewport where the world point is drawn through the editor camera. */
function clickWorld(mounted: MountedViewport, point: { x: number; y: number; z: number }, init: { shiftKey?: boolean; altKey?: boolean; button?: number } = {}): void {
  const at = defined(liveGame(mounted).worldToScreen(point), 'a visible point')
  const event = { clientX: at.x, clientY: at.y, pointerId: 1, pointerType: 'mouse', button: 0, ...init }
  fireEvent.pointerDown(mounted.canvas, event)
  fireEvent.pointerUp(mounted.canvas, event)
}

/** Every object of the scene with `name`, in scene order. */
function overlaysNamed(game: Game, name: string): THREE.Object3D[] {
  const found: THREE.Object3D[] = []
  game.scene.traverse((object) => {
    if (object.name === name) found.push(object)
  })
  return found
}

describe('picking in 3D edit mode (issue #173 CA-13)', () => {
  it('selects the entity whose Model a left click hits, through the editor camera', async () => {
    const { mounted, onSelect } = await mount()
    clickWorld(mounted, { x: -3, y: 1, z: 1 })
    expect(onSelect).toHaveBeenLastCalledWith('Crate')
    clickWorld(mounted, { x: 3, y: 1, z: 1 })
    expect(onSelect).toHaveBeenLastCalledWith('Barrel')
  })

  it('toggles the entity in the multi-selection on Shift+click', async () => {
    const { mounted, onSelect, onToggleSelect } = await mount({ selected: 'Crate' })
    clickWorld(mounted, { x: 3, y: 1, z: 1 }, { shiftKey: true })
    expect(onToggleSelect).toHaveBeenCalledWith('Barrel')
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('clears the selection on a click on empty space', async () => {
    const { mounted, onSelect } = await mount({ selected: 'Crate' })
    clickWorld(mounted, { x: 0, y: 0, z: 4 })
    expect(onSelect).toHaveBeenCalledWith(null)
  })

  it('leaves the selection alone on a touch press: a finger orbits (PR #176 finding 2)', async () => {
    const { mounted, onSelect, onToggleSelect } = await mount({ selected: 'Crate' })
    const event = { clientX: 4, clientY: 4, pointerId: 2, pointerType: 'touch', button: 0 }
    fireEvent.pointerDown(mounted.canvas, event)
    fireEvent.pointerUp(mounted.canvas, event)
    expect(onSelect).not.toHaveBeenCalled()
    expect(onToggleSelect).not.toHaveBeenCalled()
  })

  it('picks nothing on an Alt+left, middle or right press: they navigate', async () => {
    const { mounted, onSelect, onToggleSelect } = await mount()
    clickWorld(mounted, { x: -3, y: 1, z: 1 }, { altKey: true })
    clickWorld(mounted, { x: -3, y: 1, z: 1 }, { button: 1 })
    clickWorld(mounted, { x: -3, y: 1, z: 1 }, { button: 2 })
    expect(onSelect).not.toHaveBeenCalled()
    expect(onToggleSelect).not.toHaveBeenCalled()
  })
})

it('keeps the selection on a Shift click on empty space without starting a marquee', async () => {
  const { mounted, onSelect, onRangeSelect } = await mount({ selected: 'Crate' })
  clickWorld(mounted, { x: 0, y: 0, z: 4 }, { shiftKey: true })
  expect(onSelect).not.toHaveBeenCalled()
  expect(onRangeSelect).not.toHaveBeenCalled()
})

it('never selects an entity by one of the copies of its Model (issue #482)', async () => {
  const crates = { name: 'Crates', components: [{ type: 'Model', props: { shape: 'box', size: 2, copies: '0 1 0 0 0 0 1 1 1;-3 1 3 0 0 0 1 1 1' } }] }
  const { mounted, game, onSelect } = await mount({ scene: { ...SCENE, entities: [...SCENE.entities, crates] } })
  // As drawn, which the fake renderer does not do: until then there is no copy a ray could hit.
  const { seen } = copyMeshes(defined(game.find('Crates')?.get(Model)).root)
  for (const mesh of seen) beforeRender(mesh, game.camera)
  expect(seen.map(({ count }) => count)).toEqual([2])

  clickWorld(mounted, { x: 0, y: 1, z: 1 })
  expect(onSelect).toHaveBeenLastCalledWith(null)
  // This copy stands in front of the Crate.
  clickWorld(mounted, { x: -3, y: 1, z: 1 })
  expect(onSelect).toHaveBeenLastCalledWith('Crate')
})

it('draws the version of a Model for the distance of the Editor Camera, and a click still selects it (issue #487)', async () => {
  const files = new ShapedModels()
  // The Viewport builds its own Game over the real loader: this stands in for what it reads.
  vi.spyOn(GltfModelBackend.prototype, 'load').mockImplementation((url) => files.load(url))
  const props = { src: boxFile([2, 2, 2]), lighter: [{ src: boxFile([1, 1, 1]), from: 25 }], drawDistance: 60 }
  const { mounted, game, onSelect } = await mount({ scene: { ...SCENE, entities: [{ name: 'Tower', position: [6, 1, 0], components: [{ type: 'Model', props }] }] } })
  await vi.waitFor(() => expect(game.assets.status.pending).toBe(0))
  const model = defined(defined(game.find('Tower')).get(Model))
  const viewport = defined(document.querySelector<HTMLElement>('.ed-viewport'), 'the viewport')
  viewport.focus()
  /** Each press takes the camera 10% farther from where it looks, 13 units away at first. */
  const farther = async (presses: number): Promise<unknown> => {
    for (let press = 0; press < presses; press += 1) fireEvent.keyDown(viewport, { key: '-' })
    await tick()
    return model.drawnVersion
  }

  expect([await farther(0), await farther(8), await farther(9)]).toEqual([0, 1, 'none'])
  expect(game.simulate).toBe(false)
  clickWorld(mounted, { x: 6, y: 1, z: 0 })
  expect(onSelect).toHaveBeenLastCalledWith('Tower')
})

describe('the DEV hook’s viewportPick (issue #446)', () => {
  it('picks what a real click there selects, and no entity on the ground', async () => {
    const uninstall = installEditorDevHook(() => {})
    const { mounted, game, onSelect } = await mount()
    const hook = defined(window.__waicaEditor, 'the DEV hook')
    const pickAt = (point: { x: number; y: number; z: number }) => {
      const at = defined(game.worldToScreen(point), 'a visible point')
      return defined(hook.viewportPick(at.x, at.y), 'a pick')
    }

    const crate = { x: -3, y: 1, z: 1 }
    expect(pickAt(crate).entity).toBe(game.find('Crate'))
    expect(onSelect).not.toHaveBeenCalled()
    clickWorld(mounted, crate)
    expect(onSelect).toHaveBeenLastCalledWith('Crate')
    expect(pickAt({ x: 0, y: 0, z: 4 }).entity).toBeNull()
    uninstall()
  })
})

const visibleBoxes = (game: Game) => overlaysNamed(game, 'waica:editor-selection').filter((object) => object.visible)

it('moves loaded Models into the same mask without reselecting and keeps the meshless box', async () => {
  const ground = groundEntity()
  const groundUrl = '/src/art/hill.png'
  const files = heldFiles({ [RIG_URL]: rigBytes(), [groundUrl]: (await gray16([[0, 0], [0, 0]])).buffer })
  serveRig(files.files)
  const rig = { name: 'Rig', components: [{ type: 'Model', props: { src: RIG_URL } }] }
  const scene: SceneJson = { ...SCENE, entities: [...SCENE.entities, rig, ground] }
  const { game } = await mount({ scene, selected: 'Crate', multiSelected: ['Crate', 'Rig', 'Ground', 'Marker'] })
  const drawn = maskDraws(game)
  await tick()
  expect(game.find('Rig')?.get(Model)?.root).toBeTruthy()
  expect(visibleBoxes(game)).toHaveLength(3)
  expect(drawn.mock.calls.map(([object]) => object)).toEqual([modelMesh(game, 'Crate')])

  await files.settle(game, RIG_URL)
  await files.settle(game, groundUrl)
  await tick()
  expect(game.find('Ground')?.get(Model)?.root?.parent).toBe(game.scene)
  expect(drawn.mock.calls.slice(1).map(([object]) => object)).toEqual([modelMesh(game, 'Crate'), modelMesh(game, 'Rig'), modelMesh(game, 'Ground')])
  expect(visibleBoxes(game)).toHaveLength(1)
  expect(visibleBoxes(game)[0]).toMatchObject({ box: { min: { x: -6.5, y: -0.5, z: 3.5 } } })
})

it('uses the skinned mesh in its drawn pose, with the vertex deformation of its material', async () => {
  serveRig()
  const rig = { name: 'Rig', components: [{ type: 'Model', props: { src: RIG_URL } }] }
  const { game } = await mount({ scene: { ...SCENE, entities: [rig] }, selected: 'Rig' })
  await game.assets.ready()
  const mesh = modelMesh(game, 'Rig')
  if (!(mesh instanceof THREE.SkinnedMesh)) throw new Error('expected a skinned mesh')
  const material = new THREE.MeshStandardNodeMaterial()
  material.positionNode = positionLocal.add(vec3(0, 0.125, 0))
  mesh.material = material
  game.scene.updateMatrixWorld(true)
  const rest = mesh.getVertexPosition(0, new THREE.Vector3())
  defined(mesh.skeleton.bones[0]).position.x += 2
  game.scene.updateMatrixWorld(true)
  const posed = mesh.getVertexPosition(0, new THREE.Vector3())
  const drawn = maskDraws(game)
  let drawnPosition: THREE.Vector3 | undefined
  drawn.mockImplementation((object) => {
    if (object instanceof THREE.SkinnedMesh) drawnPosition = object.getVertexPosition(0, new THREE.Vector3())
  })
  await tick()
  expect(posed.distanceTo(rest)).toBeGreaterThan(0.1)
  const args = defined(drawn.mock.calls[0], 'one skinned draw')
  const [object, , camera, geometry, coverage] = args
  expect(object).toBe(mesh)
  expect(camera).toBe(game.camera)
  expect(geometry).toBe(mesh.geometry)
  expect(coverage).toMatchObject({ positionNode: material.positionNode, depthTest: false })
  expect(drawnPosition).toEqual(posed)
})

describe('a prefab’s children in the 3D edit view (issue #362, ADR 0061)', () => {
  const KNIGHT: PrefabJson = {
    waicaPrefab: 1,
    type: 'character',
    components: [{ type: 'Model', props: { shape: 'box', size: 2 } }],
    children: [{ name: 'Blade', position: [0, 2, 0], components: [{ type: 'Model', props: { shape: 'box', size: 1 } }] }],
  }
  const KNIGHTS: SceneJson = { ...SCENE, entities: [{ name: 'Knight', prefab: 'characters/knight', position: [0, 1, 0] }] }
  const registry: SceneRegistry = { ...REGISTRY_3D, prefabs: { 'characters/knight': KNIGHT } }

  it('selects the instance on a click on its prefab’s child: the child is no entry of the scene', async () => {
    const { mounted, onSelect } = await mount({ scene: KNIGHTS, registry })
    clickWorld(mounted, { x: 0, y: 3, z: 0.5 })
    expect(onSelect).toHaveBeenLastCalledWith('Knight')
  })

  it('outlines only the selected Model but keeps the children in the framing bounds', async () => {
    const { game } = await mount({ scene: KNIGHTS, registry, selected: 'Knight' })
    const drawn = maskDraws(game)
    await tick()
    expect(visibleBoxes(game)).toHaveLength(0)
    expect(drawn.mock.calls.map(([object]) => object)).toEqual([modelMesh(game, 'Knight')])
    const box = defined(selectionBounds(game, { selected: 'Knight' }))
    expect([box.min.toArray(), box.max.toArray()]).toEqual([[-1, 0, -1], [1, 3.5, 1]])
  })
})

describe('icons for meshless entities and the camera (issue #173 CA-14)', () => {
  it('draws a constant-size billboard for every Sun, PointLight, entity without a Model and the scene camera', async () => {
    const { game } = await mount()
    const icons = overlaysNamed(game, 'waica:editor-icon').filter((object): object is THREE.Sprite => object instanceof THREE.Sprite && object.visible)
    const at = icons.map((icon) => icon.position.toArray()).sort()
    expect(at).toEqual([[-6, 0, 4], [0, 3, -4], [0, 6, 12], [5, 4, -6]].sort())
    for (const icon of icons) expect(icon.material.sizeAttenuation).toBe(false)
  })

  it("selects an icon's entity on a click, and opens the camera inspector from the camera icon", async () => {
    const { mounted, onSelect, onSelectCamera } = await mount()
    clickWorld(mounted, { x: 0, y: 3, z: -4 })
    expect(onSelect).toHaveBeenLastCalledWith('Lamp')
    clickWorld(mounted, { x: 5, y: 4, z: -6 })
    expect(onSelect).toHaveBeenLastCalledWith('Daylight')
    clickWorld(mounted, { x: -6, y: 0, z: 4 })
    expect(onSelect).toHaveBeenLastCalledWith('Marker')

    // Orbit away from the scene camera so its icon is in view.
    defined(document.querySelector<HTMLElement>('.ed-viewport'), 'the viewport').focus()
    for (let step = 0; step < 4; step += 1) fireEvent.keyDown(defined(document.querySelector<HTMLElement>('.ed-viewport'), 'the viewport'), { key: '-' })
    await tick()
    clickWorld(mounted, { x: 0, y: 6, z: 12 })
    expect(onSelectCamera).toHaveBeenCalledTimes(1)
  })

  it('draws an icon for a Model with no mesh yet, so a broken one can still be clicked (PR #176 finding 3)', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')))
    const scene: SceneJson = { ...SCENE, entities: [...SCENE.entities, { name: 'Broken', position: [0, 0, 6], components: [{ type: 'Model', props: { src: 'missing.glb' } }] }] }
    const { mounted, game, onSelect } = await mount({ scene })
    const icons = overlaysNamed(game, 'waica:editor-icon').filter((object) => object.visible).map((icon) => icon.position.toArray())
    expect(icons).toContainEqual([0, 0, 6])
    clickWorld(mounted, { x: 0, y: 0, z: 6 })
    expect(onSelect).toHaveBeenLastCalledWith('Broken')
    vi.unstubAllGlobals()
  })
})

it('draws no icon, box, outline or helper in Play', async () => {
  const { game } = await mount({ mode: 'play', selected: 'Crate' })
  expect(game.drawEditOverlay).toBeNull()
  expect(fakeRendering.renderTargets).toHaveLength(0)
  for (const name of ['waica:editor-icon', 'waica:editor-selection']) {
    expect(overlaysNamed(game, name).filter((object) => object.visible)).toHaveLength(0)
  }
})
