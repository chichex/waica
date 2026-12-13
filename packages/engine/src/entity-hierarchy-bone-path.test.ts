// @vitest-environment happy-dom
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import twinHands from '../fixtures/twin-hands.gltf?raw'
import { gltfSceneNodes, parseGltfDocument } from './assets/glb-document.js'
import type { LoadedModel, ModelBackend } from './assets/model-backend.js'
import { boneMatches } from './bone-path.js'
import { Model } from './components/model.js'
import type { Game } from './game.js'
import { loadScene, type SceneEntityJson } from './scene.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { stepFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

// Issue #361, ADR 0060: a bone is named by a path when its name repeats in the
// glb. The fixture holds two `hand.r` nodes: one under `Knight`, one under
// `Squire/arm`, which three's loader renames `handr_1`, in a scene named
// `Duel` (as Blender names its `Scene`).

use3dTestEnvironment()

/** three's real loader over one glTF document, whatever url is asked for. */
class GltfTextBackend implements ModelBackend {
  constructor(private readonly json: string) {}

  async load(): Promise<LoadedModel> {
    const gltf = await new GLTFLoader().parseAsync(this.json, '')
    return { scene: gltf.scene, animations: gltf.animations }
  }
}

const PAIR: SceneEntityJson = { name: 'Pair', position: [10, 0, 0], components: [{ type: 'Model', props: { src: '/twin-hands.gltf' } }] }

/** Where a child hung from `bone` of the Pair stands once the glTF has loaded. */
async function hungFrom(bone: string): Promise<number[]> {
  const { game } = await ready3dGame(undefined, undefined, { models: new GltfTextBackend(twinHands) })
  loadScene(game, scene3d([PAIR, { name: 'Sword', parent: 'Pair', bone, position: [0, 0, 0] }]), registryOf({ Model }))
  await game.assets.ready()
  stepFrame(game)
  return position(game, 'Sword')
}

const position = (game: Game, name: string): number[] =>
  defined(game.find(name), name).position.toArray().map((value) => Number(value.toFixed(6)) || 0)

describe('a bone named by a path (ADR 0060)', () => {
  it('takes the first node of a repeated name, in the glb’s tree order', async () => {
    expect(await hungFrom('hand.r')).toEqual([8.5, 1, 0])
  })

  it('names each repeated node by a node above it, at any depth', async () => {
    expect(await hungFrom('Knight/hand.r')).toEqual([8.5, 1, 0])
    expect(await hungFrom('Squire/hand.r')).toEqual([12.5, 1, 0])
    expect(await hungFrom('Squire/arm/hand.r')).toEqual([12.5, 1, 0])
  })

  it('compares each name as three keeps it, as a plain bone does', async () => {
    expect(await hungFrom('Squire/handr')).toEqual([12.5, 1, 0])
  })

  it('hangs from the parent itself when no node lies at that path', async () => {
    expect(await hungFrom('Knight/arm/hand.r')).toEqual([10, 0, 0])
  })

  it('finds a node where validate_project’s tree does, never through what holds the glTF', async () => {
    const tree = gltfSceneNodes(defined(parseGltfDocument(twinHands)))
    // The scene's group, the Model's `waica:model` group and the handle's root hold the glTF's nodes, but are none of them.
    for (const bone of ['Duel/Squire/hand.r', 'Duel', 'waica:model/Knight/hand.r', 'Squire/hand.r', 'Knight/arm/hand.r']) {
      const inTree = [...boneMatches(tree, bone, (node) => node.name)].length > 0
      expect({ bone, hangsFromParent: (await hungFrom(bone)).join() === '10,0,0' }).toEqual({ bone, hangsFromParent: !inTree })
    }
  })
})
