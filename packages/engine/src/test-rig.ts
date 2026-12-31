// Test support for the animation tests (issue #166), excluded from builds: a
// 3D Game over the real GltfModelBackend with the checked-in skinned rig
// served by a stubbed fetch, entities that draw and animate it, and the bones
// the clips move.
import * as THREE from 'three/webgpu'
import { expect, vi } from 'vitest'
import rig from '../fixtures/rig.glb?inline'
import { GltfModelBackend, type LoadedModel, type ModelBackend } from './assets/model-backend.js'
import { Animator } from './components/animator.js'
import { Model } from './components/model.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import { loadScene, type SceneEntityJson, type SceneRegistry } from './scene.js'
import { StateMachine } from './state/state-machine.js'
import { meshesUnder, ready3dGame, registryOf, scene3d } from './test-game-3d.js'
import { stepFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

export const RIG_URL = '/rig.glb'

/** The rig's bytes, decoded from the data URI Vite inlines the file as. */
export function rigBytes(): ArrayBuffer {
  const base64 = rig.slice(rig.indexOf(',') + 1)
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)).buffer
}

/** The files a stubbed `fetch` serves besides the rig, by url: their bytes, or a promise that holds them back. */
export type ServedFiles = Readonly<Record<string, ArrayBuffer | Promise<ArrayBuffer>>>

/** A `fetch` that serves `files`, the rig for RIG_URL (unless `files` holds that url) and a 404 for any other url. */
export function serveRig(files: ServedFiles = {}): void {
  vi.stubGlobal('fetch', async (request: RequestInfo | URL) => {
    const asked = request instanceof Request ? request.url : String(request)
    const file = Object.entries(files).find(([url]) => asked.endsWith(url))?.[1]
    const bytes = file ?? (asked.endsWith(RIG_URL) ? rigBytes() : undefined)
    return bytes === undefined ? new Response('not found', { status: 404 }) : new Response(await bytes, { status: 200 })
  })
}

/**
 * `files` as a stubbed `fetch` holds them back. `settle` lets one arrive, once
 * the Game asked for them all, and waits until only the held ones are pending.
 */
export function heldFiles(files: Readonly<Record<string, ArrayBuffer>>): { files: ServedFiles; settle: (game: Game, url: string) => Promise<void> } {
  const arrivals = new Map<string, () => void>()
  const hold = (url: string, bytes: ArrayBuffer): Promise<ArrayBuffer> =>
    new Promise((resolve) => {
      arrivals.set(url, () => resolve(bytes))
    })
  return {
    files: Object.fromEntries(Object.entries(files).map(([url, bytes]) => [url, hold(url, bytes)])),
    settle: async (game, url) => {
      defined(arrivals.get(url), `a held ${url}`)()
      arrivals.delete(url)
      await vi.waitFor(() => expect(game.assets.status.pending).toBe(arrivals.size))
    },
  }
}

/** The real loader, giving every file `clips` after its own (issue #207: the synthetic root-motion clips). */
class RigWithClips implements ModelBackend {
  private readonly loader = new GltfModelBackend()

  constructor(private readonly clips: readonly THREE.AnimationClip[]) {}

  async load(url: string): Promise<LoadedModel> {
    const loaded = await this.loader.load(url)
    return { scene: loaded.scene, animations: [...loaded.animations, ...this.clips] }
  }
}

/** What a rig Game adds to the rig: clips after each file's own, other files it may load, components the scene may name besides Model, Animator and StateMachine, and the registry's bone maps. */
export interface RigGameOptions {
  clips?: readonly THREE.AnimationClip[]
  files?: ServedFiles
  components?: SceneRegistry['components']
  boneMaps?: SceneRegistry['boneMaps']
}

/**
 * A ready 3D Game loading glTFs through the real loader, with `entities`
 * spawned from the scene. StateMachine is registered because Animator updates
 * after it: a schedule naming an unregistered component fails closed.
 */
export async function rigGame(entities: SceneEntityJson[] = [], options: RigGameOptions = {}): Promise<Game> {
  serveRig(options.files)
  const { game } = await ready3dGame(undefined, undefined, { models: new RigWithClips(options.clips ?? []) })
  loadScene(game, scene3d(entities), { ...registryOf({ Model, Animator, StateMachine, ...options.components }), boneMaps: options.boneMaps })
  return game
}

/** A loaded rig Game whose one entity, `Rig`, has an Animator of the given props. */
export async function animatedRig(animator: Record<string, unknown> = {}, options: RigGameOptions = {}): Promise<{ game: Game; entity: Entity; animator: Animator }> {
  const game = await rigGame([rigEntity('Rig', animator)], options)
  await game.assets.ready()
  const entity = defined(game.find('Rig'))
  return { game, entity, animator: defined(entity.get(Animator)) }
}

/** A scene entity drawing the rig with an Animator of the given props. */
export function rigEntity(name: string, animator: Record<string, unknown> = {}): SceneEntityJson {
  return { name, components: [{ type: 'Model', props: { src: RIG_URL } }, { type: 'Animator', props: animator }] }
}

/** The rig's bones in skin order: root, leg.L and leg.R (three drops the dot from a node name: legL, legR). */
export function bonesOf(entity: Entity): THREE.Bone[] {
  const root = defined(defined(entity.get(Model)).handle, 'a model handle').root
  const skinned = meshesUnder(root).find((mesh): mesh is THREE.SkinnedMesh => mesh instanceof THREE.SkinnedMesh)
  return defined(skinned, 'a skinned mesh').skeleton.bones
}

/** A bone's local quaternion as plain numbers. */
export function quaternionOf(bone: THREE.Bone): number[] {
  return bone.quaternion.toArray()
}

/** `frames` whole Simulation Steps, each followed by the render pass. */
export function step(game: Game, frames: number): void {
  for (let frame = 0; frame < frames; frame += 1) stepFrame(game)
}
