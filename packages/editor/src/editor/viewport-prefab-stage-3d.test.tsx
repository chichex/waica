// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { GltfModelBackend, PointLight, SpotLight, Sun, THREE, type Game } from '@waica/engine'
import { ShapedModels } from '../../../engine/src/physics-3d/test-model-collider'
import { serveRig } from '../../../engine/src/test-rig'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { installEditorDevHook } from '../dev-hook'
import { STAGE_CAMERA } from './prefab-stage'
import { BOX_URL, groundOf, keyOf, liveLoop, mountStage, shown, tick } from './test-prefab-stage-3d'
import { installViewportHost, liveGame, mountViewport, mouseAt, removeViewportHost } from './test-viewport'
import { STAGE_GROUND_NAME, STAGE_KEY_LIGHT } from './viewport-3d-stage'

const VIEW_KEY = 'waica:editor:view'

beforeEach(() => {
  localStorage.removeItem(VIEW_KEY)
  installViewportHost()
  serveRig()
})
afterEach(removeViewportHost)

const groundToggle = (pressed?: boolean): HTMLElement => screen.getByRole('button', { name: 'Show ground', pressed })

function perspectiveOf(camera: unknown): THREE.PerspectiveCamera {
  if (!(camera instanceof THREE.PerspectiveCamera)) throw new Error('expected a perspective camera')
  return camera
}

const round = (values: readonly number[]): number[] => values.map((value) => Math.round(value * 1000) / 1000 + 0)
const boundsOf = (game: Game, name: string): THREE.Box3 => new THREE.Box3().setFromObject(defined(game.find(name)).node)
const modelLoaded = (name: string) => (game: Game): boolean => !boundsOf(game, name).isEmpty()

/** How far the camera's view direction is from pointing at `point`, in degrees. */
function aimError(camera: THREE.PerspectiveCamera, point: THREE.Vector3): number {
  const toPoint = point.clone().sub(camera.position).normalize()
  return THREE.MathUtils.radToDeg(camera.getWorldDirection(new THREE.Vector3()).angleTo(toPoint))
}

describe('the 3D Prefab Stage (issue #297)', () => {
  it('shows the prefab through the Editor Camera with its collider, and no scene camera, gizmo or 🎥', async () => {
    const { game } = await mountStage('objects/crate')

    expect(game.space).toBe('3d')
    expect(game.camera).not.toBe(game.cameraRig.sceneCamera)
    expect(shown(game, 'waica:editor-collider')).toHaveLength(1)
    expect(shown(game, 'waica:editor-grid-3d')).toHaveLength(1)
    expect(shown(game, 'waica:editor-selection')).toHaveLength(0)
    const frame = fakeRendering.draws.at(-1)?.scene
    expect(frame instanceof THREE.Scene && frame.getObjectByName('waica:editor-outline')).toBeTruthy()
    // The crate has a mesh, and the stage has no scene camera: no icon at all.
    expect(shown(game, 'waica:editor-icon')).toHaveLength(0)
    expect(shown(game, 'waica:editor-frustum')).toHaveLength(0)
    expect(game.scene.getObjectByName('waica:editor-gizmo')).toBeUndefined()
    expect(screen.queryByTitle('Move (W)')).toBeNull()
    expect(screen.queryByTitle("Go to the scene camera's pose")).toBeNull()
    expect(screen.getByTitle('Frame selection (F)')).toBeDefined()
  })
})

describe('the 3D Prefab Stage’s lighting (issue #297)', () => {
  it('lights a prefab that brings no light with its key light, which is no entity', async () => {
    const { game } = await mountStage('objects/crate')
    const key = keyOf(game)

    expect(key.visible).toBe(true)
    expect(key.castShadow).toBe(true)
    expect([key.color.getHex(), key.intensity]).toEqual([STAGE_KEY_LIGHT.color, STAGE_KEY_LIGHT.intensity])
    const travel = key.target.getWorldPosition(new THREE.Vector3()).sub(key.getWorldPosition(new THREE.Vector3())).normalize()
    expect(round(travel.toArray())).toEqual(round(new THREE.Vector3(...STAGE_KEY_LIGHT.direction).normalize().toArray()))
    expect(game.entities.map((entity) => entity.name)).toEqual(['crate'])
    expect(game.lighting.ambient).toEqual({ color: '#c8d4ff', intensity: 0.6 })
  })

  it("leaves a prefab with a light of its own to its light: no key light, the light's icon and range drawn", async () => {
    const { game } = await mountStage('tiles/torch')

    expect(keyOf(game)).toMatchObject({ visible: false, castShadow: false })
    const own = defined(game.find('torch')?.get(PointLight)?.light)
    expect(own.castShadow).toBe(true)
    expect(shown(game, 'waica:editor-icon')).toHaveLength(1)
    expect(shown(game, 'waica:editor-light-range')).toHaveLength(1)
    fireEvent.click(groundToggle())
    await tick()
    expect(own.castShadow).toBe(true)
  })
})

describe('stage local shadow coverage (issue #528)', () => {
  it.each([PointLight, SpotLight])('covers a low authored $componentName’s distant shadow in the initial framing', async (Light) => {
    const { game } = await mountStage('objects/crate')
    const pose = game.camera.position.toArray()
    const own = defined(game.find('crate')).add<PointLight | SpotLight>(Light, { offsetY: 1.1, offsetZ: 1.5, shadowMaxDistance: 20 })
    if (own instanceof SpotLight) {
      // This shadow is within 15 units of axial depth but more than 15 units from the light.
      own.direction = [0.5, 0, -1]
      own.angle = 35
      own.shadowMaxDistance = 15
    }
    await tick()

    expect(keyOf(game)).toMatchObject({ visible: false, castShadow: false })
    expect(own.light?.castShadow).toBe(true)
    expect(game.camera.position.toArray()).toEqual(pose)
    // The ray from (0, 1.1, 1.5) passes through the top of the crate at (0, 1, 0).
    const shadow = new THREE.Vector3(0, 0, -15)
    expectInView(shadow, game.camera)
    if (own instanceof SpotLight) expectInView(shadow, defined(game.shadows.prepareSpotCamera(own)))
    else expect(shadow.distanceTo(new THREE.Vector3(0, 1.1, 1.5))).toBeLessThan(game.shadows.resolve(own).maxDistance)
    expectGroundCovers(game, shadow)
  })
})

describe('stage directional shadow coverage (issue #528)', () => {
  it('covers the distant shadow of a low authored Sun without moving the camera', async () => {
    const { game } = await mountStage('objects/crate')
    const pose = game.camera.position.toArray()
    const sun = defined(game.find('crate')).add(Sun, { direction: [0, -0.075, -1] })
    await tick()

    const light = defined(sun.light)
    expect(light.castShadow).toBe(true)
    expect(keyOf(game)).toMatchObject({ visible: false, castShadow: false })
    expect(game.camera.position.toArray()).toEqual(pose)
    // The ray from the crate's top travels far down the stage, well past the key light's footprint.
    const shadow = new THREE.Vector3(0, 0, -1 / 0.075)
    expectInView(shadow, game.camera)
    expectGroundAndMapCover(game, shadow, light)
  })

  it('keeps lighting without casting when the view no longer admits a fit', async () => {
    const { game } = await mountStage('objects/crate')
    const light = keyOf(game)
    expect(light.castShadow).toBe(true)
    const camera = perspectiveOf(game.camera)
    const far = camera.far
    camera.far = camera.near
    await tick()

    expect(light).toMatchObject({ visible: true, castShadow: false, intensity: STAGE_KEY_LIGHT.intensity })
    camera.far = far
    await tick()
    expect(light.castShadow).toBe(true)
  })
})

describe('the shadow-catching ground on the 3D Prefab Stage (issue #528)', () => {
  it('receives shadows at y=0 but is neither an entity nor a pick target', async () => {
    const uninstall = installEditorDevHook(() => {})
    try {
      const { game, mounted } = await mountStage('objects/crate')
      const ground = groundOf(game)
      expect(ground).toMatchObject({ position: { y: 0 }, visible: true, receiveShadow: true, castShadow: false, material: { transparent: true, depthWrite: false } })
      expect(ground.parent).toBe(game.scene)
      const raycast = vi.spyOn(ground, 'raycast')
      const { clientX, clientY } = mouseAt(game, [1.8, 0, 0])
      const pick = window.__waicaEditor?.viewportPick(clientX, clientY)
      expect(pick).toMatchObject({ entity: null, point: { y: 0 } }) // Ordinary analytic ground hit.
      expect(raycast).not.toHaveBeenCalled()
      const onSelect = vi.fn()
      mounted.rerender({ onSelect })
      fireEvent.pointerDown(mounted.canvas, { clientX, clientY, button: 0, pointerType: 'mouse', pointerId: 1 })
      expect(onSelect).toHaveBeenCalledWith(null)
    } finally {
      uninstall()
    }
  })
})

describe('the Show ground preference (issue #528)', () => {
  it('toggles without changing Game, camera or grid, disposes its resources, and remembers the choice on reopen', async () => {
    const { game, mounted } = await mountStage('objects/crate')
    const ground = groundOf(game)
    const pose = game.camera.position.toArray()
    const disposeGeometry = vi.spyOn(ground.geometry, 'dispose')
    const disposeMaterial = vi.spyOn(ground.material, 'dispose')
    fireEvent.click(groundToggle(true))
    await tick()
    expect(liveGame(mounted)).toBe(game)
    expect(game.camera.position.toArray()).toEqual(pose)
    expect(shown(game, 'waica:editor-grid-3d')).toHaveLength(1)
    expect(ground.visible).toBe(false)
    expect(keyOf(game)).toMatchObject({ visible: true, castShadow: false })
    cleanup()
    expect(ground.parent).toBeNull()
    expect(disposeGeometry).toHaveBeenCalledOnce()
    expect(disposeMaterial).toHaveBeenCalledOnce()

    const reopened = await mountStage('objects/crate')
    expect(groundOf(reopened.game).visible).toBe(false)
    fireEvent.click(groundToggle(false))
    await tick()
    expect(groundOf(reopened.game).visible).toBe(true)
    expect(keyOf(reopened.game).castShadow).toBe(true)
  })

  it('ignores a non-boolean ground preference', async () => {
    localStorage.setItem(VIEW_KEY, JSON.stringify({ ground: 'false' }))
    const { game } = await mountStage('objects/crate')
    expect(groundToggle(true)).toBeDefined()
    expect(groundOf(game).visible).toBe(true)
  })

  it.each([{ space: '3d', prefabStage: false }, { space: '2d', prefabStage: true }] as const)('has no plane or toggle in $space with prefabStage=$prefabStage', async ({ space, prefabStage }) => {
    const mounted = mountViewport({ scene: { waicaScene: 3, render: { space }, entities: [] }, prefabStage })
    await tick()
    expect(liveGame(mounted).scene.getObjectByName(STAGE_GROUND_NAME)).toBeUndefined()
    expect(screen.queryByRole('button', { name: 'Show ground' })).toBeNull()
  })
})

describe('the 3D Prefab Stage’s framing (issue #297)', () => {
  it('frames the prefab from the three-quarter view as soon as it has a size', async () => {
    const { game, name } = await mountStage('objects/crate')
    const camera = perspectiveOf(game.camera)
    const sphere = boundsOf(game, name).getBoundingSphere(new THREE.Sphere())
    const startDirection = new THREE.Vector3(...defined(STAGE_CAMERA.position)).sub(new THREE.Vector3(...defined(STAGE_CAMERA.target))).normalize()

    expect(aimError(camera, sphere.center)).toBeLessThan(0.01)
    expect(camera.position.distanceTo(sphere.center)).toBeCloseTo(sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)), 3)
    expect(camera.position.clone().sub(sphere.center).normalize().angleTo(startDirection)).toBeLessThan(1e-4)
  })

  it('waits for a Model to load before framing it, and stays at the start pose while it never does', async () => {
    const hero = await mountStage('characters/hero', modelLoaded('hero'))
    const heroCenter = boundsOf(hero.game, 'hero').getCenter(new THREE.Vector3())
    expect(aimError(perspectiveOf(hero.game.camera), heroCenter)).toBeLessThan(0.01)
    removeViewportHost()
    installViewportHost()
    serveRig()

    const { game } = await mountStage('objects/ghost')
    act(() => defined(liveLoop(), 'the live loop')(32))
    expect(round(perspectiveOf(game.camera).position.toArray())).toEqual(STAGE_CAMERA.position)
    expect(shown(game, 'waica:editor-selection')).toHaveLength(1)
    expect(game.drawEditOverlay).toBeNull()
  })

  it('keeps the pose it settled at across a stage rebuild instead of framing again', async () => {
    const { mounted, game } = await mountStage('objects/crate')
    const surface = defined(document.querySelector<HTMLElement>('.ed-viewport'), 'the viewport element')
    surface.focus()
    fireEvent.keyDown(surface, { key: 'ArrowRight' })
    const navigated = round(perspectiveOf(game.camera).position.toArray())

    mounted.rerender({ epoch: 2 })
    await tick(() => mounted.handle().game() !== game)
    act(() => defined(liveLoop(), 'the live loop')(32))

    expect(round(perspectiveOf(liveGame(mounted).camera).position.toArray())).toEqual(navigated)
  })
})

function holdRowModel(): ShapedModels {
  const files = new ShapedModels()
  files.hold(BOX_URL)
  // The Viewport builds its own Game over the real loader: this stands in for what it reads.
  vi.spyOn(GltfModelBackend.prototype, 'load').mockImplementation((url) => files.load(url))
  return files
}

function expectInView(point: THREE.Vector3, camera: THREE.Camera): void {
  const ndc = point.clone().project(camera)
  expect(Math.max(Math.abs(ndc.x), Math.abs(ndc.y), Math.abs(ndc.z))).toBeLessThan(1)
}

function expectGroundCovers(game: Game, point: THREE.Vector3): void {
  const ground = groundOf(game)
  expect(ground.visible).toBe(true)
  const local = ground.worldToLocal(point.clone())
  expect(Math.max(Math.abs(local.x), Math.abs(local.y))).toBeLessThan(0.5)
}

function expectGroundAndMapCover(game: Game, point: THREE.Vector3, light = keyOf(game)): void {
  expectGroundCovers(game, point)
  expectInView(point, light.shadow.camera)
}

describe('the 3D Prefab Stage of a prefab with copies (issue #482)', () => {
  it('frames every copy once the file arrives, also the ones the camera did not see', async () => {
    const files = holdRowModel()
    const { game } = await mountStage('objects/row')
    expect(round(perspectiveOf(game.camera).position.toArray())).toEqual(STAGE_CAMERA.position)
    expect(boundsOf(game, 'row').isEmpty()).toBe(true)

    files.release(BOX_URL)
    await tick(() => modelLoaded('row')(game))

    const bounds = boundsOf(game, 'row')
    expect([bounds.min.toArray(), bounds.max.toArray()].map(round)).toEqual([[-21, -1, -1], [31, 1, 1]])
    const camera = perspectiveOf(game.camera)
    const sphere = bounds.getBoundingSphere(new THREE.Sphere())
    expect(aimError(camera, sphere.center)).toBeLessThan(0.01)
    expect(camera.position.distanceTo(sphere.center)).toBeCloseTo(sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)), 3)
    for (const x of [-20, 30]) expectGroundAndMapCover(game, new THREE.Vector3(x, 0, 0))
  })

  it('follows the view even when the pose settled before the copies loaded', async () => {
    const files = holdRowModel()
    const { game } = await mountStage('objects/row')
    const initialSize = groundOf(game).scale.x
    fireEvent.click(screen.getByTitle('Zoom out'))
    await tick()
    const pose = game.camera.position.toArray()
    const navigatedSize = groundOf(game).scale.x
    expect(navigatedSize).toBeGreaterThan(initialSize)

    files.release(BOX_URL)
    await tick(() => modelLoaded('row')(game))
    expect(game.camera.position.toArray()).toEqual(pose)
    expect(groundOf(game).scale.x).toBeCloseTo(navigatedSize)
  })
})

describe('the 3D Prefab Stage of a prefab with children (issue #362, ADR 0061)', () => {
  it('frames the prefab with the children it holds', async () => {
    const { game } = await mountStage('objects/banner')
    const camera = perspectiveOf(game.camera)
    // The banner's box spans y -1..1 and its Flag's 3..5: the stage aims at the middle of both.
    const sphere = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 5, 1)).getBoundingSphere(new THREE.Sphere())

    expect(game.entities.map((entity) => entity.name)).toEqual(['banner', 'Flag'])
    expect(aimError(camera, sphere.center)).toBeLessThan(0.01)
    expect(camera.position.distanceTo(sphere.center)).toBeCloseTo(sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)), 3)
  })

  it('covers the raised Flag and its shadow when framing the Flag alone', async () => {
    const { game, mounted } = await mountStage('objects/banner')
    mounted.rerender({ selected: 'Flag' })
    fireEvent.click(screen.getByTitle('Frame selection (F)'))
    await tick()
    const camera = perspectiveOf(game.camera)
    const center = boundsOf(game, 'Flag').getCenter(new THREE.Vector3())
    expect(aimError(camera, center)).toBeLessThan(0.01)

    const top = new THREE.Vector3(-1, 5, -1)
    expectInView(top, keyOf(game).shadow.camera)
    expectGroundAndMapCover(game, top.addScaledVector(new THREE.Vector3(...STAGE_KEY_LIGHT.direction), 5))
  })
})
