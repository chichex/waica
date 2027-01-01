// @vitest-environment happy-dom
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { THREE, type SceneJson } from '@waica/engine'
import { defined } from '../../../engine/src/test-support'
import { HERO_AND_FOE, installViewportHost, liveGame, mountViewport, removeViewportHost, tickViewport, type ViewportProps } from './test-viewport'
import { loadCameraPose } from './workspace'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)

const PATH = 'src/scenes/align.scene.json'
const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 4, 12], target: [0, 0, 0], fov: 50 },
  entities: [{ name: 'Foe', position: [4, 1, -2], rotation: [0, 45, 90], scale: [1, 2, 1] }],
}
beforeEach(() => {
  installViewportHost()
  localStorage.clear()
})
afterEach(removeViewportHost)

async function setup(overrides: Partial<ViewportProps> = {}) {
  const onTransformed = vi.fn()
  const mounted = mountViewport({ scene: SCENE, scenePath: PATH, project: 'game', selected: 'Foe', onTransformed, onGridChange: vi.fn(), ...overrides })
  await tickViewport()
  return { game: liveGame(mounted), onTransformed }
}

const ENTITY_TO_VIEW = 'Entity to View V'
const VIEW_TO_ENTITY = 'View to Entity Shift+V'
const align = (name: string): HTMLElement => screen.getByRole('button', { name })
const openAlign = (): void => { fireEvent.click(align('Align')) }
const key = (target: HTMLElement, reverse = false): boolean => fireEvent.keyDown(target, { key: reverse ? 'V' : 'v', shiftKey: reverse })

function alignFrom(input: 'menu' | 'keys', reverse = false): void {
  if (input === 'menu') {
    openAlign()
    fireEvent.click(align(reverse ? VIEW_TO_ENTITY : ENTITY_TO_VIEW))
  } else key(document.body, reverse)
}

it.each(['menu', 'keys'] as const)('moves the entity to the Editor Camera pose from the %s without writing scale', async (input) => {
  const { game, onTransformed } = await setup()
  const camera = game.camera
  const entity = defined(game.find('Foe'))
  alignFrom(input)
  expect(entity.position.distanceTo(camera.position)).toBeLessThan(1e-6)
  expect(entity.node.quaternion.angleTo(camera.quaternion)).toBeLessThan(1e-6)
  expect(entity.scale.toArray()).toEqual([1, 2, 1])
  expect(onTransformed).toHaveBeenCalledExactlyOnceWith([{ name: 'Foe', transform: {
    position: camera.position.toArray(), rotation: [expect.any(Number), 0, 0],
  } }])
  expect(game.cameraRig.sceneCamera.position.toArray()).toEqual([0, 4, 12])
})

function underRig(scale: [number, number, number]): SceneJson {
  return {
    ...SCENE,
    camera: { kind: 'perspective', position: [10, 2, 10], target: [0, 2, 0] },
    entities: [
      { name: 'Rig', position: [1, 2, 3], scale },
      { name: 'Foe', parent: 'Rig', position: [1, 0, -3], rotation: [0, 10, 0], scale: [1, 2, 1] },
    ],
  }
}

it.each([[-1, 1, 1], [-2, 3, 2]] satisfies [number, number, number][])('matches the camera under a reflected parent scaled (%s, %s, %s)', async (x, y, z) => {
  const { game, onTransformed } = await setup({ scene: underRig([x, y, z]) })
  const entity = defined(game.find('Foe'))
  alignFrom('keys')
  expect(entity.position.distanceTo(game.camera.position)).toBeLessThan(1e-6)
  expect(entity.node.quaternion.angleTo(game.camera.quaternion)).toBeLessThan(1e-6)
  expect(entity.local?.scale.toArray()).toEqual([1, 2, 1])
  expect(onTransformed).toHaveBeenCalledTimes(1)
})

it('does not partly align a child when the parent frame would shear the requested pose', async () => {
  const { game, onTransformed } = await setup({ scene: underRig([2, 1, 1]) })
  const entity = defined(game.find('Foe'))
  const before = entity.position.clone()
  const rotation = entity.node.quaternion.clone()
  alignFrom('keys')
  expect(entity.position.equals(before)).toBe(true)
  expect(entity.node.quaternion.equals(rotation)).toBe(true)
  expect(onTransformed).not.toHaveBeenCalled()
})

it.each(['menu', 'keys'] as const)('looks along the entity from the %s, dropping roll and keeping the orbit radius', async (input) => {
  const { game, onTransformed } = await setup()
  const camera = game.camera
  const entity = defined(game.find('Foe'))
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(entity.node.quaternion)
  alignFrom(input, true)
  expect(camera.position.distanceTo(entity.position)).toBeLessThan(1e-6)
  expect(camera.getWorldDirection(new THREE.Vector3()).distanceTo(forward)).toBeLessThan(1e-6)
  expect(new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).y).toBeCloseTo(0)
  const pose = defined(loadCameraPose('game', PATH))
  expect(camera.position.distanceTo(new THREE.Vector3(...pose.target))).toBeCloseTo(Math.hypot(4, 12))
  expect(game.cameraRig.sceneCamera.position.toArray()).toEqual([0, 4, 12])
  expect(onTransformed).not.toHaveBeenCalled()
})

it.each([
  { selected: null }, { selected: 'Foe', multiSelected: ['Foe', 'Other'] }, { selected: 'not-an-entity' },
])('disables the menu and shortcuts without a single valid selection: %j', async (selection) => {
  const { game, onTransformed } = await setup(selection)
  openAlign()
  for (const name of [ENTITY_TO_VIEW, VIEW_TO_ENTITY]) expect(align(name)).toHaveProperty('disabled', true)
  expect(key(document.body)).toBe(true)
  expect(key(document.body, true)).toBe(true)
  expect(game.camera.position.distanceTo(new THREE.Vector3(0, 4, 12))).toBeLessThan(1e-6)
  expect(onTransformed).not.toHaveBeenCalled()
})

it('does not let the Prefab Stage write the entity pose', async () => {
  const { onTransformed } = await setup({ prefabStage: true })
  openAlign()
  expect(align(ENTITY_TO_VIEW)).toHaveProperty('disabled', true)
  expect(align(VIEW_TO_ENTITY)).toHaveProperty('disabled', false)
  expect(key(document.body)).toBe(true)
  expect(onTransformed).not.toHaveBeenCalled()
})

it('does not claim either key while typing', async () => {
  const { game, onTransformed } = await setup()
  const before = game.camera.position.clone()
  const input = screen.getByTitle('Grid cell size (world units)')
  expect(key(input)).toBe(true)
  expect(key(input, true)).toBe(true)
  expect(game.camera.position.equals(before)).toBe(true)
  expect(onTransformed).not.toHaveBeenCalled()
})

it.each(['play', '2d'] as const)('does not expose or run alignment in %s', async (view) => {
  const { game, onTransformed } = await setup(view === '2d' ? { scene: HERO_AND_FOE, selected: 'Hero' } : { mode: 'play' })
  const before = game.camera.position.clone()
  expect(screen.queryByRole('button', { name: 'Align' })).toBeNull()
  expect(key(document.body)).toBe(true)
  expect(key(document.body, true)).toBe(true)
  expect(game.camera.position.equals(before)).toBe(true)
  expect(onTransformed).not.toHaveBeenCalled()
})
