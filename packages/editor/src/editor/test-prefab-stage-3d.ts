// A real 3D Prefab Stage under the fake renderer. Tests keep the Three scene
// graph, model loading, picking and the Editor Camera, but don't draw pixels.
import { act } from '@testing-library/react'
import { vi } from 'vitest'
import { Animator, Collider, Model, PointLight, SpotLight, Sun, THREE, type Game, type PrefabJson, type SceneRegistry } from '@waica/engine'
import { boxFile } from '../../../engine/src/physics-3d/test-model-collider'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { RIG_URL } from '../../../engine/src/test-rig'
import { defined } from '../../../engine/src/test-support'
import { prefabStageScene } from './prefab-stage'
import { GRID, liveGame, mountViewport, type MountedViewport } from './test-viewport'
import { STAGE_GROUND_NAME, STAGE_KEY_LIGHT_NAME } from './viewport-3d-stage'

export const BOX_URL = boxFile([2, 2, 2])
const MOVE = { param: 'speed', points: [{ clip: 'idle', at: 0 }, { clip: 'walk', at: 1 }], smoothing: 0 }
const PREFABS: Record<string, PrefabJson> = {
  'objects/crate': {
    waicaPrefab: 1,
    type: 'object',
    components: [
      { type: 'Model', props: { shape: 'box', size: 2 } },
      { type: 'Collider', props: { shape: 'box', size: [2, 2, 2] } },
    ],
  },
  'tiles/torch': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Model', props: { shape: 'box', size: 0.5 } },
      { type: 'PointLight', props: { distance: 6, offsetY: 0.6 } },
    ],
  },
  'characters/hero': {
    waicaPrefab: 1,
    type: 'character',
    components: [{ type: 'Model', props: { src: RIG_URL } }, { type: 'Animator', props: { initialClip: 'idle', clips: { jump: { loop: false, fade: 0 } }, blends: { Move: MOVE } } }],
  },
  'objects/ghost': { waicaPrefab: 1, type: 'object', components: [{ type: 'Model', props: { src: '/missing.glb' } }] },
  'objects/banner': {
    waicaPrefab: 1,
    type: 'object',
    components: [{ type: 'Model', props: { shape: 'box', size: 2 } }],
    children: [{ name: 'Flag', position: [0, 4, 0], components: [{ type: 'Model', props: { shape: 'box', size: 2 } }] }],
  },
  // Boxes of side 2 at x -20 and 30, once the file has arrived.
  'objects/row': { waicaPrefab: 1, type: 'object', components: [{ type: 'Model', props: { src: BOX_URL, copies: '-20 0 0 0 0 0 1 1 1;30 0 0 0 0 0 1 1 1' } }] },
}
const REGISTRY: SceneRegistry = { components: { Model, Collider, PointLight, SpotLight, Sun, Animator }, prefabs: PREFABS }

export const liveLoop = (): ((time: number) => void) | null | undefined =>
  fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop

/** Lets the Game's renderer and physics settle until `ready` holds, then runs one frame. */
export async function tick(ready: () => boolean = () => true): Promise<void> {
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

/** The Prefab Stage of `ref`, as the editor mounts it: selected and with no scene file. */
export async function mountStage(ref: string, ready: (game: Game) => boolean = () => true): Promise<{ mounted: MountedViewport; game: Game; name: string }> {
  const name = ref.slice(ref.lastIndexOf('/') + 1)
  const mounted = mountViewport({ scene: prefabStageScene(ref, name, '3d'), scenePath: undefined, registry: REGISTRY, prefabStage: true, selected: name, grid: { ...GRID, show: true }, onGridChange: () => {} })
  await tick(() => {
    const game = mounted.handle().game()
    return game !== null && ready(game)
  })
  return { mounted, game: liveGame(mounted), name }
}

/** The visible objects of the scene with `name`. */
export function shown(game: Game, name: string): THREE.Object3D[] {
  const found: THREE.Object3D[] = []
  game.scene.traverseVisible((object) => {
    if (object.name === name) found.push(object)
  })
  return found
}

export function groundOf(game: Game): THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowNodeMaterial> {
  const ground = game.scene.getObjectByName(STAGE_GROUND_NAME)
  if (!(ground instanceof THREE.Mesh) || !(ground.geometry instanceof THREE.PlaneGeometry) || !(ground.material instanceof THREE.ShadowNodeMaterial)) {
    throw new Error('expected a shadow-only ground plane')
  }
  return ground as THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowNodeMaterial>
}

export function keyOf(game: Game): THREE.DirectionalLight {
  const light = game.scene.getObjectByName(STAGE_KEY_LIGHT_NAME)
  if (!(light instanceof THREE.DirectionalLight)) throw new Error('expected a stage key light')
  return light
}
