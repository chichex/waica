// @vitest-environment happy-dom
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { ParticleEmitter, ParticleEmitter3D, type Game, type PrefabJson, type SceneEntityJson, type SceneJson, type SceneRegistry } from '@waica/engine'
import { particleMeshes, type ParticleMesh } from '../../../engine/src/components/test-particle-emitter'
import { fakeRendering } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'
import { prefabStageScene } from './prefab-stage'
import { installViewportHost, liveGame, mountViewport, removeViewportHost, type MountedViewport, type ViewportProps } from './test-viewport'

// Issue #453: in edit mode the stage shows the particles of the selected ParticleEmitter3D, and of no other.

beforeEach(installViewportHost)
afterEach(removeViewportHost)

/** One particle every 20 ms, a frame of `frames`; none dies while a test runs. */
const EMISSION = { rate: 50, lifetime: 60 }
const burning = (name: string, x: number): SceneEntityJson => ({
  name,
  position: [x, 0, 0],
  components: [{ type: 'ParticleEmitter3D', props: { ...EMISSION, velocity: [0, 1, 0] } }],
})
const SCENE: SceneJson = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective' },
  entities: [burning('Fire', 0), burning('Smoke', 3), { name: 'Rock', position: [-3, 0, 0] }],
}
const TORCH: PrefabJson = { waicaPrefab: 1, type: 'object', components: [{ type: 'ParticleEmitter3D', props: EMISSION }] }
const REGISTRY: SceneRegistry = { components: { ParticleEmitter, ParticleEmitter3D }, prefabs: { 'objects/torch': TORCH } }

const liveLoop = (): ((time: number) => void) | undefined => fakeRendering.renderers.find((renderer) => !renderer.disposed && renderer.loop)?.loop ?? undefined

/** The Viewport with Fire selected, unless `overrides` says otherwise, once its Game's loop runs. */
async function mountStage(overrides: Partial<ViewportProps> = {}): Promise<{ mounted: MountedViewport; game: Game }> {
  const mounted = mountViewport({ scene: SCENE, registry: REGISTRY, selected: 'Fire', ...overrides })
  await act(async () => {
    await vi.waitFor(
      () => {
        if (!liveLoop()) throw new Error('the loop has not started yet')
      },
      { timeout: 5_000 },
    )
  })
  return { mounted, game: liveGame(mounted) }
}

/** The stage's clock in milliseconds: what the live loop is called with and the preview measures (performance.now). */
let clock = 0

/** Runs `count` frames of the live loop, 20 ms apart. */
function frames(count: number): void {
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock)
  try {
    for (let frame = 0; frame < count; frame += 1) {
      clock += 20
      act(() => defined(liveLoop(), 'the live loop')(clock))
    }
  } finally {
    now.mockRestore()
  }
}

const emitterOf = (game: Game, name: string): ParticleEmitter3D => defined(defined(game.find(name)).get(ParticleEmitter3D))

/** The particle meshes the last frame drew. */
const drawnBatches = (game: Game): ParticleMesh[] =>
  particleMeshes(game).filter(({ visible, geometry }) => visible && geometry.hasAttribute('color') && geometry.getAttribute('color').itemSize === 4)

/** The red of each particle the last frame drew: its intensity, for a white one. */
function drawnReds(game: Game): number[] {
  const { geometry } = defined(drawnBatches(game)[0], 'a drawn particle mesh')
  return Array.from({ length: geometry.drawRange.count / 6 }, (_, slot) => geometry.getAttribute('color').getX(slot * 4))
}

const iconsShown = (game: Game): number => game.scene.children.filter(({ name, visible }) => name === 'waica:editor-icon' && visible).length

describe('the stage shows the particles of the selected 3D emitter (issue #453)', () => {
  it('emits and moves them at the real time between frames, and no other emitter’s', async () => {
    const { game } = await mountStage()
    frames(10)

    // The first frame takes the nominal step, 1/60 s, and the other nine 20 ms each.
    expect(emitterOf(game, 'Fire').active).toBe(9)
    expect(emitterOf(game, 'Smoke').active).toBe(0)
    expect(drawnBatches(game)).toHaveLength(1)
    expect(game.simulate).toBe(false)
  })

  it('gives a changed value to the particles that come out after it', async () => {
    const { mounted, game } = await mountStage()
    frames(5)
    expect(new Set(drawnReds(game))).toEqual(new Set([1]))
    const before = drawnReds(game).length

    act(() => mounted.handle().applyProp('Fire', 'ParticleEmitter3D', 'intensity', 4))
    frames(3)
    expect(drawnReds(game)).toEqual([...Array<number>(before).fill(1), 4, 4, 4])
  })

  it('shows them on the Prefab Stage too', async () => {
    const { game } = await mountStage({ scene: prefabStageScene('objects/torch', 'torch', '3d'), scenePath: undefined, prefabStage: true, selected: 'torch' })
    frames(10)

    expect(emitterOf(game, 'torch').active).toBe(9)
  })
})

describe('the stage ends the particle preview (issue #453)', () => {
  it.each<[string, (mounted: MountedViewport) => void]>([
    ['nothing is selected', (mounted) => mounted.rerender({ selected: null })],
    ['another entity is selected', (mounted) => mounted.rerender({ selected: 'Rock' })],
    ['its emitting is turned off', (mounted) => mounted.handle().applyProp('Fire', 'ParticleEmitter3D', 'emitting', false)],
  ])('at once when %s, and keeps the icons', async (_, end) => {
    const { mounted, game } = await mountStage()
    frames(5)
    expect(drawnBatches(game)).toHaveLength(1)
    const icons = iconsShown(game)

    act(() => end(mounted))
    frames(1)
    expect(emitterOf(game, 'Fire').active).toBe(0)
    expect(drawnBatches(game)).toHaveLength(0)
    // The three entities have no Model, and the scene camera has its own.
    expect([icons, iconsShown(game)]).toEqual([4, 4])
  })

  it('and starts the other emitter’s when that one is selected', async () => {
    const { mounted, game } = await mountStage()
    frames(5)
    mounted.rerender({ selected: 'Smoke' })
    frames(5)

    expect(emitterOf(game, 'Fire').active).toBe(0)
    expect(emitterOf(game, 'Smoke').active).toBe(4)
  })
})

describe('the particle preview touches nothing else (issue #453)', () => {
  it('leaves the scene JSON, the other entities and every edit callback alone', async () => {
    const before = structuredClone(SCENE)
    const edits = {
      onMoved: vi.fn(), onMovedMany: vi.fn(), onTransformed: vi.fn(), onCameraMoved: vi.fn(), onBoxResized: vi.fn(),
      onBoxMoved: vi.fn(), onPolygonChanged: vi.fn(), onTilemapStroke: vi.fn(), onDropPrefab: vi.fn(),
    }
    const { game } = await mountStage(edits)
    const places = (): number[][] => game.entities.map((entity) => entity.position.toArray())
    const start = places()
    frames(20)

    expect(emitterOf(game, 'Fire').active).toBeGreaterThan(0)
    expect(SCENE).toEqual(before)
    expect(places()).toEqual(start)
    for (const [name, edit] of Object.entries(edits)) expect(edit, name).not.toHaveBeenCalled()
  })

  it('does not run in Play, where the Game steps the emitter', async () => {
    const step = vi.spyOn(ParticleEmitter3D.prototype, 'previewStep')
    const { game } = await mountStage({ mode: 'play' })
    frames(5)

    expect(game.simulate).toBe(true)
    expect(step).not.toHaveBeenCalled()
  })

  it('shows none of a selected 2D emitter', async () => {
    const scene: SceneJson = { waicaScene: 3, entities: [{ name: 'Dust', position: [0, 0], components: [{ type: 'ParticleEmitter', props: EMISSION }] }] }
    const { game } = await mountStage({ scene, selected: 'Dust' })
    frames(10)

    expect(defined(defined(game.find('Dust')).get(ParticleEmitter)).active).toBe(0)
  })
})
