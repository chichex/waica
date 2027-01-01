// @vitest-environment happy-dom
import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { Collider, Model, PointLight, Sun, THREE, type Game, type SceneJson, type SceneRegistry } from '@waica/engine'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { GRID, installViewportHost, liveGame, mountViewport, removeViewportHost } from './test-viewport'
import { GridMaterial, GRID_STYLE, groundPlaneInView } from './viewport-3d-grid'

const REGISTRY_3D: SceneRegistry = { components: { Model, Sun, PointLight, Collider } }

const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 6, 12], target: [0, 0, 0], fov: 50, near: 0.5, far: 80 },
  entities: [
    { name: 'Daylight', position: [2, 5, 1], components: [{ type: 'Sun', props: { direction: [0, -3, 4] } }] },
    { name: 'Lamp', position: [0, 3, -4], components: [{ type: 'PointLight', props: { distance: 6, offsetY: 1 } }] },
    { name: 'Glow', position: [4, 1, 0], components: [{ type: 'PointLight', props: { distance: 0 } }] },
    { name: 'Wall', position: [-3, 1, 0], components: [{ type: 'Collider', props: { shape: 'box', size: [2, 3, 0.5], offset: [0, 0.5, 0] } }] },
    { name: 'Ball', position: [0, 1, 3], components: [{ type: 'Collider', props: { shape: 'sphere', radius: 0.75, sensor: true } }] },
    { name: 'Pill', position: [3, 0, 3], components: [{ type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8 } }] },
  ],
}

const storage = new Map<string, string>()

beforeEach(() => {
  installViewportHost()
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
    clear: () => storage.clear(),
  })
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

async function mount(overrides: Parameters<typeof mountViewport>[0] = {}) {
  const mounted = mountViewport({ scene: SCENE, registry: REGISTRY_3D, showCamera: true, grid: { ...GRID, show: true, size: 0.5 }, onGridChange: () => {}, ...overrides })
  await tick()
  return { mounted, game: liveGame(mounted) }
}

/** The visible objects of the scene with `name`. */
function shown(game: Game, name: string): THREE.Object3D[] {
  const found: THREE.Object3D[] = []
  game.scene.traverseVisible((object) => {
    if (object.name === name) found.push(object)
  })
  return found
}

/** Every object of the scene with `name`, visible or not. */
function overlaysOf(game: Game, name: string): THREE.Object3D[] {
  const found: THREE.Object3D[] = []
  game.scene.traverse((object) => {
    if (object.name === name) found.push(object)
  })
  return found
}

const round = (values: readonly number[]): number[] => values.map((value) => Math.round(value * 1000) / 1000 + 0)

function gridOf(game: Game) {
  const [overlay] = shown(game, 'waica:editor-grid-3d')
  const grid = overlay?.children[0]
  if (!(grid instanceof THREE.Mesh) || !(grid.material instanceof GridMaterial)) throw new Error('expected the grid triangle')
  const geometry: unknown = grid.geometry
  if (!(geometry instanceof THREE.BufferGeometry)) throw new Error('expected grid geometry')
  return { overlay, material: grid.material, geometry }
}

describe('the 3D grid', () => {
  it('keeps one triangle and blends lines against the scene depth without writing it', async () => {
    const { game, mounted } = await mount()
    const { overlay, geometry, material } = gridOf(game)
    const positions: unknown = geometry.getAttribute('position')
    expect(positions).toMatchObject({ count: 3 })
    expect(overlay).toBeInstanceOf(THREE.Group)
    expect(overlay?.renderOrder).toBe(Number.POSITIVE_INFINITY)
    expect(material).toMatchObject({ transparent: false, blending: THREE.CustomBlending, depthTest: true, depthWrite: false })
    expect(material.depthNode).not.toBeNull()
    expect(material.cell.value).toBe(0.5)
    expect(GRID_STYLE).toMatchObject({ majorEvery: 10, xAxis: 0xd8484f, zAxis: 0x4a74e0 })

    game.camera.position.set(0, 0.01, 1000)
    game.camera.lookAt(1, 0, -1000)
    mounted.rerender({ grid: { ...GRID, size: 0.01 } })
    await tick()
    const next = gridOf(game)
    expect(next.geometry).toBe(geometry)
    expect(next.material).toBe(material)
    expect(material.cell.value).toBe(0.01)
  })

  it.each([4, -4])('finds the ground at the same depth with the camera at y=%i', (height) => {
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(0, height, 3)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const plane = groundPlaneInView(camera)
    const ray = new THREE.Vector3(0, 0, -1)
    expect(1 / plane.dot(ray)).toBeCloseTo(5)
    expect(plane.dot(ray.negate())).toBeLessThan(0)
  })
})

it('follows the grid toggle and size, and is not drawn in Play', async () => {
  const { mounted, game } = await mount()
  mounted.rerender({ grid: { ...GRID, show: false, size: 0.5 } })
  await tick()
  expect(shown(game, 'waica:editor-grid-3d')).toHaveLength(0)
  mounted.rerender({ grid: { ...GRID, show: true, size: 2 } })
  await tick()
  expect(gridOf(game).material.cell.value).toBe(2)
  expect(shown(game, 'waica:editor-icon').length).toBeGreaterThan(0)

  const play = await mount({ mode: 'play' })
  expect(shown(play.game, 'waica:editor-grid-3d')).toHaveLength(0)
})

it('does not build a 3D grid in a 2D view', async () => {
  const { game } = await mount({ scene: { waicaScene: 3, entities: [] } })
  expect(overlaysOf(game, 'waica:editor-grid-3d')).toHaveLength(0)
})

describe('the helpers (issue #173 CA-17)', () => {
  it("draws the scene camera's frustum with its fov, near, far and the viewport's aspect", async () => {
    const { game } = await mount()
    const [frustum] = shown(game, 'waica:editor-frustum')
    if (!(frustum instanceof THREE.CameraHelper)) throw new Error('expected a CameraHelper')
    const lens = frustum.camera
    if (!(lens instanceof THREE.PerspectiveCamera)) throw new Error('expected a perspective lens')
    expect([lens.fov, lens.near, lens.far]).toEqual([50, 0.5, 80])
    expect(lens.aspect).toBeCloseTo(800 / 600)
    expect(round(lens.position.toArray())).toEqual([0, 6, 12])
  })

  it("uses the project's resolution for the frustum's aspect when it has one", async () => {
    const { game } = await mount({ resolution: { width: 640, height: 360 } })
    const [frustum] = shown(game, 'waica:editor-frustum')
    if (!(frustum instanceof THREE.CameraHelper) || !(frustum.camera instanceof THREE.PerspectiveCamera)) throw new Error('expected a perspective CameraHelper')
    expect(frustum.camera.aspect).toBeCloseTo(16 / 9)
  })

  it("points an arrow from each Sun's entity along its direction", async () => {
    const { game } = await mount()
    const [arrow] = shown(game, 'waica:editor-sun-direction')
    if (!(arrow instanceof THREE.ArrowHelper)) throw new Error('expected an ArrowHelper')
    expect(arrow.position.toArray()).toEqual([2, 5, 1])
    const along = new THREE.Vector3(0, 1, 0).applyQuaternion(arrow.quaternion)
    expect(round(along.toArray())).toEqual([0, -0.6, 0.8])
  })

})

describe('freeing what the helpers drew (PR #176 finding 5)', () => {
  it("disposes a collider's old wire when its shape changes, and every overlay with the edit view", async () => {
    const { game, mounted } = await mount()
    const before = overlaysOf(game, 'waica:editor-collider')
    const geometries = before.flatMap((holder) => holder.children).filter((child): child is THREE.LineSegments => child instanceof THREE.LineSegments).map((line) => line.geometry)
    const disposed = geometries.map(() => vi.fn())
    geometries.forEach((geometry, index) => geometry.addEventListener('dispose', defined(disposed[index], 'listener')))
    const collider = defined(game.find('Wall')?.components.find((component) => component instanceof Collider), 'collider')
    collider.size = [4, 4, 4]
    await tick()
    expect(disposed.filter((listener) => listener.mock.calls.length > 0)).toHaveLength(1)

    const { geometry, material } = gridOf(game)
    const gone = [vi.spyOn(geometry, 'dispose'), vi.spyOn(material, 'dispose')]
    mounted.rerender({ mode: 'play' })
    await tick()
    expect(gone.every((listener) => listener.mock.calls.length === 1)).toBe(true)
    expect(overlaysOf(game, 'waica:editor-grid-3d')).toHaveLength(0)
  })
})

describe('the light, collider and toggle helpers (issue #173 CA-17)', () => {
  it("rings each PointLight's range at its distance, and draws none for an unlimited one", async () => {
    const { game } = await mount()
    const ranges = shown(game, 'waica:editor-light-range')
    expect(ranges).toHaveLength(1)
    expect(defined(ranges[0]).position.toArray()).toEqual([0, 4, -4])
    expect(defined(ranges[0]).scale.toArray()).toEqual([6, 6, 6])
  })

  it("wires each Collider's shape, sensors alike, at the entity with its offset", async () => {
    const { game } = await mount()
    const wires = shown(game, 'waica:editor-collider')
    expect(wires).toHaveLength(3)
    const boundsOf = (index: number): number[] => {
      const box = new THREE.Box3().setFromObject(defined(wires[index]))
      return round([...box.min.toArray(), ...box.max.toArray()])
    }
    const all = [0, 1, 2].map(boundsOf).sort()
    expect(all).toEqual(
      [
        [-4, 0, -0.25, -2, 3, 0.25],
        [-0.75, 0.25, 2.25, 0.75, 1.75, 3.75],
        [2.6, -0.9, 2.6, 3.4, 0.9, 3.4],
      ].sort(),
    )
  })

  it('hides every helper behind 👁, remembered per user, and draws none in Play', async () => {
    const { game } = await mount()
    fireEvent.click(screen.getByTitle('Show helpers'))
    await tick()
    for (const name of ['waica:editor-frustum', 'waica:editor-sun-direction', 'waica:editor-light-range', 'waica:editor-collider']) {
      expect(shown(game, name), name).toHaveLength(0)
    }
    expect(JSON.parse(storage.get('waica:editor:view') ?? '{}')).toMatchObject({ helpers: false })
    expect(screen.getByTitle('Show helpers').getAttribute('aria-pressed')).toBe('false')

    const play = await mount({ mode: 'play' })
    for (const name of ['waica:editor-frustum', 'waica:editor-sun-direction', 'waica:editor-light-range', 'waica:editor-collider', 'waica:editor-icon']) {
      expect(shown(play.game, name), name).toHaveLength(0)
    }
  })
})

it.each(['Daylight', 'Lamp'])('follows 👁 and effective shadow state for %s without hiding the all-lights helpers (CA-14)', async (selected) => {
  const { game } = await mount({ selected })
  const name = selected === 'Daylight' ? 'waica:editor-shadow-sun' : 'waica:editor-shadow-point'
  expect(shown(game, name)).toHaveLength(1)
  fireEvent.click(screen.getByTitle('Show helpers'))
  await tick()
  expect(shown(game, name)).toHaveLength(0)
  fireEvent.click(screen.getByTitle('Show helpers'))
  game.shadows.quality = 'off'
  await tick()
  expect(shown(game, name)).toHaveLength(0)
  expect(shown(game, 'waica:editor-sun-direction')).toHaveLength(1)
  expect(shown(game, 'waica:editor-light-range')).toHaveLength(1)
  game.shadows.quality = 'high'
  const component = defined(defined(game.find(selected)).components.find((candidate) => candidate instanceof Sun || candidate instanceof PointLight))
  if (!(component instanceof Sun || component instanceof PointLight)) throw new Error('expected the selected light')
  component.castShadows = false
  await tick()
  expect(shown(game, name)).toHaveLength(0)
  component.castShadows = true
  await tick()
  expect(shown(game, name)).toHaveLength(1)
})

it('keeps coverage read-only and outside casting and receiving (CA-14)', async () => {
  const onSelect = vi.fn()
  const onMoved = vi.fn()
  const onTransformed = vi.fn()
  const scene = structuredClone(SCENE)
  const before = JSON.stringify(scene)
  const { game, mounted } = await mount({ scene, selected: 'Daylight', onSelect, onMoved, onTransformed })
  for (const selected of ['Daylight', 'Lamp']) {
    mounted.rerender({ selected })
    await tick()
    const name = selected === 'Daylight' ? 'waica:editor-shadow-sun' : 'waica:editor-shadow-point'
    const helper = defined(shown(game, name)[0])
    helper.traverse((object) => {
      expect(object.castShadow).toBe(false)
      expect(object.receiveShadow).toBe(false)
    })
    const component = defined(game.find(selected))
    expect(component.node.position.toArray()).toEqual(selected === 'Daylight' ? [2, 5, 1] : [0, 3, -4])
  }
  expect(JSON.stringify(scene)).toBe(before)
  expect(onSelect).not.toHaveBeenCalled()
  expect(onMoved).not.toHaveBeenCalled()
  expect(onTransformed).not.toHaveBeenCalled()
  mounted.rerender({ mode: 'play' })
  await tick()
  expect(overlaysOf(game, 'waica:editor-shadow-sun')).toHaveLength(0)
  expect(overlaysOf(game, 'waica:editor-shadow-point')).toHaveLength(0)
})
