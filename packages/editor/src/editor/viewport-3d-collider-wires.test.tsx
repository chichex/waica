// @vitest-environment happy-dom
import { act } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { Collider, GltfModelBackend, Model, THREE, type Game, type SceneComponentJson, type SceneJson } from '@waica/engine'
import { boxFile, ShapedModels } from '../../../engine/src/physics-3d/test-model-collider'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { installViewportHost, liveGame, mountViewport, removeViewportHost } from './test-viewport'

// Issue #466: the wires of the shapes that are not a box, a sphere or a capsule.

beforeEach(installViewportHost)
afterEach(removeViewportHost)

/** Draws one frame of the live Viewport, once its loop runs. */
async function tick(): Promise<void> {
  const loop = (): ((time: number) => void) | null | undefined => fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop
  await act(() => vi.waitFor(() => expect(loop()).toBeTruthy(), { timeout: 5_000 }))
  act(() => defined(loop() ?? undefined, 'the loop of the Viewport')(16))
}

/** The edit view of a scene with one Collider of that shape at (1, 0, 0), after the components given and with the extra shapes given. */
async function viewOf(shape: string, before: SceneComponentJson[] = [], shapes: unknown[] = []): Promise<Game> {
  const collider: SceneComponentJson = { type: 'Collider', props: { shape, radius: 0.5, height: 3, offset: [0, 1, 0], shapes } }
  const scene: SceneJson = {
    waicaScene: 3,
    render: { space: '3d' },
    camera: { kind: 'perspective' },
    entities: [{ name: 'Solid', position: [1, 0, 0], components: [...before, collider] }],
  }
  const mounted = mountViewport({ scene, registry: { components: { Model, Collider } } })
  await tick()
  return liveGame(mounted)
}

/** The box around the Collider's wire, or null while it draws none. */
function wired(game: Game): number[] | null {
  const box = new THREE.Box3().setFromObject(defined(game.scene.getObjectByName('waica:editor-collider'), 'the wire'))
  return box.isEmpty() ? null : [...box.min.toArray(), ...box.max.toArray()].map((value) => Math.round(value * 1e3) / 1e3 + 0)
}

/** The box around each wire of the Collider's extra shapes, in order; undefined while there is none of them. */
function extrasWired(game: Game): number[][] | undefined {
  const holder = game.scene.getObjectByName('waica:editor-collider-shapes')
  holder?.updateWorldMatrix(true, true)
  return holder?.children.map((wire) => {
    // From its vertices: the box of a turned wire is not the box of its box.
    const box = new THREE.Box3().setFromObject(wire, true)
    return [...box.min.toArray(), ...box.max.toArray()].map((value) => Math.round(value * 1e3) / 1e3 + 0)
  })
}

const colliderOf = (game: Game): Collider => defined(game.find('Solid')?.get(Collider))

it('draws each extra shape at its offset and its turn, at the scale of the engine, and its own as before (issue #472)', async () => {
  const game = await viewOf('cylinder', [], [{ size: [2, 0.5, 1], offset: [1, 0, 0], rotation: [0, 0, 90] }, { shape: 'sphere', radius: 0.5, offset: [0, 3, 0] }])
  expect(wired(game)).toEqual([0.5, -0.5, -0.5, 1.5, 2.5, 0.5])
  expect(extrasWired(game)).toEqual([[1.75, -1, -0.5, 2.25, 1, 0.5], [0.5, 2.5, -0.5, 1.5, 3.5, 0.5]])

  defined(game.find('Solid')).scale.set(1, 2, 1)
  await tick()

  // The box is 0.5 tall along its own y, which lies along the entity's x: that is what the scale doubles.
  expect(extrasWired(game)).toEqual([[1.5, -1, -0.5, 2.5, 1, 0.5], [0, 5, -1, 2, 7, 1]])
})

it('draws the extra shapes again as one is edited, added or removed, and leaves out what is no shape (issue #472)', async () => {
  const game = await viewOf('cylinder', [], [{}])
  expect(extrasWired(game)).toEqual([[0.5, -0.5, -0.5, 1.5, 0.5, 0.5]])

  colliderOf(game).shapes = [{ size: [2, 2, 2] }, { shape: 'mesh' } as never, { shape: 'cylinder', radius: 1, height: 1 }]
  await tick()
  expect(extrasWired(game)).toEqual([[0, -1, -1, 2, 1, 1], [0, -0.5, -1, 2, 0.5, 1]])

  colliderOf(game).shapes = []
  await tick()
  expect(extrasWired(game)).toBeUndefined()
})

it('is as wide and tall as the cylinder', async () => {
  expect(wired(await viewOf('cylinder'))).toEqual([0.5, -0.5, -0.5, 1.5, 2.5, 0.5])
})

it('stays round as the entity is scaled, as wide as the larger of x and z, like its body', async () => {
  const game = await viewOf('cylinder')

  defined(game.find('Solid')).scale.set(1, 2, 3)
  await tick()

  expect(wired(game)).toEqual([-0.5, -1, -1.5, 2.5, 5, 1.5])
})

it.each(['mesh', 'hull'])('of a %s appears with the file of its Model and changes with its src', async (shape) => {
  const files = new ShapedModels()
  const held = boxFile([2, 4, 6])
  files.hold(held)
  // The Viewport builds its own Game over the real loader: this stands in for what it reads.
  vi.spyOn(GltfModelBackend.prototype, 'load').mockImplementation((url) => files.load(url))
  const game = await viewOf(shape, [{ type: 'Model', props: { src: held } }])
  expect(wired(game)).toBeNull()

  files.release(held)
  await game.assets.ready()
  await tick()
  expect(wired(game)).toEqual([0, -1, -3, 2, 3, 3])

  defined(game.find('Solid')?.get(Model)).src = boxFile([2, 2, 2])
  await game.assets.ready()
  await tick()
  expect(wired(game)).toEqual([0, 0, -1, 2, 2, 1])
})
