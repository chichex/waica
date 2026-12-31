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

import { Animator, Collider, GltfModelBackend, Model, PointLight, THREE, type Game, type PrefabJson, type SceneRegistry } from '@waica/engine'
import { boxFile, ShapedModels } from '../../../engine/src/physics-3d/test-model-collider'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { RIG_URL, serveRig } from '../../../engine/src/test-rig'
import { defined } from '../../../engine/src/test-support'
import { prefabStageScene, STAGE_CAMERA } from './prefab-stage'
import { GRID, installViewportHost, liveGame, mountViewport, removeViewportHost, type MountedViewport } from './test-viewport'
import { STAGE_KEY_LIGHT, STAGE_KEY_LIGHT_NAME } from './viewport-3d-stage'

// Issue #297: a 3D archetype's prefab is edited on a 3D Prefab Stage, through the 3D edit view.

const CRATE: PrefabJson = {
  waicaPrefab: 1,
  type: 'object',
  components: [
    { type: 'Model', props: { shape: 'box', size: 2 } },
    { type: 'Collider', props: { shape: 'box', size: [2, 2, 2] } },
  ],
}
const TORCH: PrefabJson = {
  waicaPrefab: 1,
  type: 'tile',
  components: [
    { type: 'Model', props: { shape: 'box', size: 0.5 } },
    { type: 'PointLight', props: { distance: 6, offsetY: 0.6 } },
  ],
}
const BOX_URL = boxFile([2, 2, 2])
const MOVE = { param: 'speed', points: [{ clip: 'idle', at: 0 }, { clip: 'walk', at: 1 }], smoothing: 0 }
const HERO: PrefabJson = {
  waicaPrefab: 1,
  type: 'character',
  components: [{ type: 'Model', props: { src: RIG_URL } }, { type: 'Animator', props: { initialClip: 'idle', clips: { jump: { loop: false, fade: 0 } }, blends: { Move: MOVE } } }],
}
const GHOST: PrefabJson = { waicaPrefab: 1, type: 'object', components: [{ type: 'Model', props: { src: '/missing.glb' } }] }
const BANNER: PrefabJson = {
  waicaPrefab: 1,
  type: 'object',
  components: [{ type: 'Model', props: { shape: 'box', size: 2 } }],
  children: [{ name: 'Flag', position: [0, 4, 0], components: [{ type: 'Model', props: { shape: 'box', size: 2 } }] }],
}
/** Boxes of side 2 at x -20 and 30, too far apart for one view of the stage, once the file has arrived. */
const ROW: PrefabJson = { waicaPrefab: 1, type: 'object', components: [{ type: 'Model', props: { src: BOX_URL, copies: '-20 0 0 0 0 0 1 1 1;30 0 0 0 0 0 1 1 1' } }] }
const PREFABS: Record<string, PrefabJson> = { 'objects/row': ROW, 'objects/crate': CRATE, 'tiles/torch': TORCH, 'characters/hero': HERO, 'objects/ghost': GHOST, 'objects/banner': BANNER }
const REGISTRY: SceneRegistry = { components: { Model, Collider, PointLight, Animator }, prefabs: PREFABS }

beforeEach(() => {
  installViewportHost()
  serveRig()
})
afterEach(removeViewportHost)

const liveLoop = (): ((time: number) => void) | null | undefined =>
  fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop

/** Lets the live Game's renderer and physics settle until `ready` holds, then runs one frame of its loop. */
async function tick(ready: () => boolean = () => true): Promise<void> {
  await act(async () => {
    await vi.waitFor(
      () => {
        if (!liveLoop() || !ready()) throw new Error('the stage is not ready yet')
      },
      { timeout: 5_000 },
    )
  })
  act(() => defined(liveLoop(), 'the live loop')(16))
}

/** The Prefab Stage of `ref`, as the editor mounts it: the prefab alone in a 3D scene, selected, with no scene file. */
async function mountStage(ref: string, ready: (game: Game) => boolean = () => true): Promise<{ mounted: MountedViewport; game: Game; name: string }> {
  const name = ref.slice(ref.lastIndexOf('/') + 1)
  const mounted = mountViewport({ scene: prefabStageScene(ref, name, '3d'), scenePath: undefined, registry: REGISTRY, prefabStage: true, selected: name, grid: { ...GRID, show: true }, onGridChange: () => {} })
  await tick(() => {
    const game = mounted.handle().game()
    return game !== null && ready(game)
  })
  return { mounted, game: liveGame(mounted), name }
}

/** The visible objects of the scene with `name`. */
function shown(game: Game, name: string): THREE.Object3D[] {
  const found: THREE.Object3D[] = []
  game.scene.traverseVisible((object) => {
    if (object.name === name) found.push(object)
  })
  return found
}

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
    const [light] = shown(game, STAGE_KEY_LIGHT_NAME)

    expect(light).toBeInstanceOf(THREE.DirectionalLight)
    const key = light as THREE.DirectionalLight
    expect([key.color.getHex(), key.intensity]).toEqual([STAGE_KEY_LIGHT.color, STAGE_KEY_LIGHT.intensity])
    expect(round(key.position.toArray())).toEqual(round(new THREE.Vector3(0.4, 1, 0.6).normalize().toArray()))
    expect(game.entities.map((entity) => entity.name)).toEqual(['crate'])
    expect(game.lighting.ambient).toEqual({ color: '#c8d4ff', intensity: 0.6 })
  })

  it("leaves a prefab with a light of its own to its light: no key light, the light's icon and range drawn", async () => {
    const { game } = await mountStage('tiles/torch')

    expect(shown(game, STAGE_KEY_LIGHT_NAME)).toHaveLength(0)
    expect(shown(game, 'waica:editor-icon')).toHaveLength(1)
    expect(shown(game, 'waica:editor-light-range')).toHaveLength(1)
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

describe('the 3D Prefab Stage of a prefab with copies (issue #482)', () => {
  it('frames every copy once the file arrives, also the ones the camera did not see', async () => {
    const files = new ShapedModels()
    files.hold(BOX_URL)
    // The Viewport builds its own Game over the real loader: this stands in for what it reads.
    vi.spyOn(GltfModelBackend.prototype, 'load').mockImplementation((url) => files.load(url))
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
})

describe('the previews on the 3D Prefab Stage (issue #297)', () => {
  it("previews a blend on the prefab itself, on the stage's live Animator", async () => {
    const { mounted, game } = await mountStage('characters/hero', (live) => live.find('hero')?.get(Animator)?.inspectState().loaded === true)

    expect(mounted.handle().previewBlend({ entity: 'hero', blend: 'Move', param: 'speed', value: 1 })).toBeNull()
    // The preview steps by the real time between frames: 16 ms each, past the 0.15 s fade from idle.
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    for (let frame = 0; frame < 12; frame += 1) {
      clock += 16
      act(() => defined(liveLoop(), 'the live loop')(clock))
    }

    expect(defined(game.find('hero')?.get(Animator)).inspectState()).toMatchObject({ current: 'Move', weights: { walk: 1 } })
    expect(game.simulate).toBe(false)
  })

  it('previews a clip of the file on the prefab, with no parameter, starting a finished one-shot again', async () => {
    const { mounted, game } = await mountStage('characters/hero', (live) => live.find('hero')?.get(Animator)?.inspectState().loaded === true)
    const animator = defined(game.find('hero')?.get(Animator))

    expect(mounted.handle().previewBlend({ entity: 'hero', blend: 'jump' })).toBeNull()
    expect(mounted.handle().previewBlend({ entity: 'hero', blend: 'nope' })).toBe('not-built')
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    const progress: number[] = []
    for (let frame = 0; frame < 40; frame += 1) {
      clock += 100
      act(() => defined(liveLoop(), 'the live loop')(clock))
      progress.push(animator.clipProgress)
    }

    expect(animator.current).toBe('jump')
    // The one-shot ran to its end, held it for that frame, and started over.
    expect(progress).toContain(1)
    expect(progress.some((value, index) => index > 0 && value < (progress[index - 1] ?? 0))).toBe(true)
    expect(game.simulate).toBe(false)
  })
})
