// @vitest-environment happy-dom
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssetLoader } from '../assets/asset-loader'
import { FakeTextureBackend, flush } from '../assets/test-helpers'
import type { Entity } from '../entity'
import type { Game } from '../game'
import { AnimatedSprite } from './animated-sprite'
import { shownCell, unbatchedGame } from '../test-sprite-batches'
import { defined } from '../test-support'

type Mesh = THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>

/** A Game with batching off over a fake backend, whose images are 64×64. */
function makeGame(): { game: Game; backend: FakeTextureBackend } {
  const backend = new FakeTextureBackend()
  return { game: unbatchedGame(new AssetLoader({ backend })), backend }
}

/** A sprite of /hero.png, a 4×2 grid unless `props` say otherwise, playing `frames` at one per second. */
function playing(frames: number[], props: Partial<AnimatedSprite> = {}): AnimatedSprite {
  const clips = { play: { frames, fps: 1 } }
  return Object.assign(new AnimatedSprite(), { texture: '/hero.png', cols: 4, rows: 2, clips, initialClip: 'play', ...props })
}

function mount(sprite: AnimatedSprite, game: unknown = {}): Mesh {
  const added: unknown[] = []
  sprite.entity = { node: { add: (child: unknown) => added.push(child) } } as unknown as Entity
  sprite.game = game as Game
  sprite.onReady()
  return added[0] as Mesh
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AnimatedSprite quad sync', () => {
  it('pins the default-anchor quad at its offsets with its declared size', () => {
    const sprite = new AnimatedSprite()
    sprite.width = 2
    sprite.height = 4
    sprite.offsetX = 3
    sprite.offsetY = -2

    const mesh = mount(sprite)

    expect(mesh.position.toArray()).toEqual([3, -2, 0])
    expect(mesh.scale.toArray()).toEqual([2, 4, 1])
  })

  it('pins a smaller packed frame to the full-size box floor', () => {
    const sprite = new AnimatedSprite()
    sprite.width = 4
    sprite.height = 2
    sprite.offsetY = 1
    sprite.cells = [
      { x: 0, y: 0, width: 4, height: 4 },
      { x: 4, y: 0, width: 2, height: 2 },
    ]
    const mesh = mount(sprite)

    ;(sprite as unknown as { showFrame(index: number): void }).showFrame(1)

    expect(mesh.position.toArray()).toEqual([0, 0.5, 0])
    expect(mesh.scale.toArray()).toEqual([2, 1, 1])
  })

  it('places the full-size box from a declared quarter-height anchor', () => {
    const sprite = new AnimatedSprite()
    sprite.height = 2
    const mesh = mount(sprite)

    sprite.anchorY = 0.25

    expect(mesh.position.y).toBe(0.5)
  })

  it('negates offsetX when flipped, mirroring the quad around its anchor', () => {
    const sprite = new AnimatedSprite()
    sprite.offsetX = 3

    const mesh = mount(sprite)
    expect(mesh.position.x).toBe(3)

    sprite.setFlipX(true)
    expect(mesh.position.x).toBe(-3)

    sprite.setFlipX(false)
    expect(mesh.position.x).toBe(3)
  })
})

describe('AnimatedSprite sheets through game.assets with batching off (CA-5)', () => {
  /** Two columns with a 2 px gap: 31 px cells, which only the image's size tells. */
  const spaced = { cols: 2, rows: 1, spacingX: 2 }

  it('requests every sheet once and re-applies the frame from the image size when a sheet settles loaded', async () => {
    const { game, backend } = makeGame()
    const extraSheets = [{ texture: '/hero-extra.png', cols: 2, rows: 1 }]
    const mesh = mount(playing([0], { ...spaced, extraSheets }), game)
    expect(backend.loadCalls).toEqual(['/hero.png', '/hero-extra.png'])
    // Before the image: the uniform-grid fallback keeps the whole cell width.
    expect(shownCell(mesh.geometry)).toEqual([0.5, 1, 0, 0])

    await game.assets.ready()
    expect(shownCell(mesh.geometry)).toEqual([31 / 64, 1, 0, 0])
  })

  it('re-applies on a cache hit too, whose settlement is already resolved', async () => {
    const { game } = makeGame()
    await game.assets.preload(['/hero.png'])

    const mesh = mount(playing([0], spaced), game)
    await flush()

    expect(shownCell(mesh.geometry)).toEqual([31 / 64, 1, 0, 0])
  })

  it('ignores a settlement that lands after onDestroy, and never disposes the cached base', async () => {
    const { game, backend } = makeGame()
    backend.hold('/hero.png')
    const sprite = playing([0], spaced)
    const mesh = mount(sprite, game)
    const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose')

    sprite.onDestroy()
    // The texture it showed and the clone that held its frame.
    expect(dispose).toHaveBeenCalledTimes(2)
    backend.release('/hero.png')
    await game.assets.ready()

    expect(dispose).toHaveBeenCalledTimes(2)
    expect(shownCell(mesh.geometry)).toEqual([0.5, 1, 0, 0])
  })
})

/** Two sprites of one sheet, each on its own frame, and the part of the texture that frame is. */
const PAIRS = [
  { sheet: 'a grid', props: {}, frames: [0, 5], cells: [[0.25, 0.5, 0, 0.5], [0.25, 0.5, 0.25, 0]] },
  {
    sheet: 'explicit cells',
    props: { cells: [{ x: 0, y: 0, width: 16, height: 32 }, { x: 16, y: 0, width: 8, height: 16 }] },
    frames: [0, 1],
    cells: [[0.25, 0.5, 0, 0.5], [0.125, 0.25, 0.25, 0.75]],
  },
  {
    sheet: 'an extra sheet',
    props: { cols: 1, rows: 1, extraSheets: [{ texture: '/more.png', cols: 2, rows: 1 }] },
    frames: [1, 2],
    cells: [[0.5, 1, 0, 0], [0.5, 1, 0.5, 0]],
  },
  { sheet: 'a sheet with no url yet', props: { texture: '' }, frames: [0, 5], cells: [[0.25, 0.5, 0, 0.5], [0.25, 0.5, 0.25, 0]] },
]

it.each(PAIRS)('with batching off, two sprites of $sheet show each its own frame of one shared texture (issue #428)', async ({ props, frames, cells }) => {
  const { game } = makeGame()
  const sprites = frames.map((frame) => playing([frame], props))
  const meshes = sprites.map((sprite) => mount(sprite, game))
  await game.assets.ready()
  for (const sprite of sprites) sprite.onUpdate(1)

  expect(meshes.map((mesh) => shownCell(mesh.geometry))).toEqual(cells)
  const [first, second] = meshes.map((mesh) => mesh.material.map)
  expect(first).toBeInstanceOf(THREE.Texture)
  expect(second).toBe(first)
  // The frame is on the quad: the shared texture stays whole.
  expect(first).toMatchObject({ repeat: { x: 1, y: 1 }, offset: { x: 0, y: 0 } })
})

it('with batching off, advancing a sprite leaves another of its sheet on its own frame, before the image arrives too (issue #428)', async () => {
  const { game, backend } = makeGame()
  backend.hold('/hero.png')
  const [walker, still] = [playing([0, 1]), playing([2])]
  const meshes = [mount(walker, game), mount(still, game)]
  const shown = (): number[][] => meshes.map((mesh) => shownCell(mesh.geometry))

  for (const sprite of [walker, still]) sprite.onUpdate(1)
  expect(shown()).toEqual([[0.25, 0.5, 0.25, 0.5], [0.25, 0.5, 0.5, 0.5]])

  backend.release('/hero.png')
  await game.assets.ready()
  walker.onUpdate(1)
  expect(shown()).toEqual([[0.25, 0.5, 0, 0.5], [0.25, 0.5, 0.5, 0.5]])
})

it('with batching off, uploads its UVs only when the frame changes (issue #428)', () => {
  const { game } = makeGame()
  const sprite = playing([0, 1])
  const uvs = mount(sprite, game).geometry.getAttribute('uv') as THREE.BufferAttribute
  sprite.onUpdate(0.25)
  const { version } = uvs

  sprite.onUpdate(0.25)
  expect(uvs.version).toBe(version)

  sprite.onUpdate(0.75)
  expect(uvs.version).toBeGreaterThan(version)
})

it('with batching off, only the last sprite of a sheet to go frees its texture (issue #428)', () => {
  const { game } = makeGame()
  const [first, second] = [playing([0]), playing([1])]
  const [mesh] = [mount(first, game), mount(second, game)]
  const dispose = vi.spyOn(defined(mesh.material.map), 'dispose')

  first.onDestroy()
  expect(dispose).not.toHaveBeenCalled()

  second.onDestroy()
  expect(dispose).toHaveBeenCalledTimes(1)
})

it('without a texture never touches game.assets and still owns an empty map', () => {
  const { game, backend } = makeGame()

  const mesh = mount(new AnimatedSprite(), game)

  expect(backend.loadCalls).toEqual([])
  expect(mesh.material.map).toBeInstanceOf(THREE.Texture)
  expect(mesh.material.map?.image).toBeNull()
})

describe('AnimatedSprite failure rule (CA-4)', () => {
  it('clears the map of a sheet that fails to load and never samples that sheet again', async () => {
    const { game, backend } = makeGame()
    backend.failUrl('/hero.png')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // Frame 0 lives on the failed main sheet, frame 2 on the healthy extra one.
    const sprite = playing([0, 2], { cols: 2, rows: 1, extraSheets: [{ texture: '/hero-extra.png', cols: 1, rows: 1 }] })

    const mesh = mount(sprite, game)
    const failed = mesh.material.map
    expect(failed).toBeInstanceOf(THREE.Texture)

    await game.assets.ready()

    expect(mesh.material.map).toBeNull()
    expect(mesh.material.color.getHex()).toBe(0xffffff)
    sprite.onUpdate(1)
    const extra = mesh.material.map
    expect(extra).toBeInstanceOf(THREE.Texture)
    expect(extra).not.toBe(failed)
    // Back on the failed sheet: its texture is never installed again.
    sprite.onUpdate(1)
    expect(mesh.material.map).toBeNull()
  })
})

describe('AnimatedSprite as a Clip Target (issue #166 CA-3)', () => {
  const DT = 1 / 60
  const SWING = { frames: [0, 1, 2, 3], fps: 8, loop: false }

  /** A sprite with no sheet url (so game.assets is never touched) whose 4-column grid makes the frame readable from its quad's UVs. */
  function swingSprite(): { sprite: AnimatedSprite; frame: () => number } {
    const sprite = new AnimatedSprite()
    sprite.cols = 4
    sprite.clips = { swing: SWING, stand: { frames: [0], fps: 1 } }
    const mesh = mount(sprite)
    return { sprite, frame: () => Math.round(shownCell(mesh.geometry)[2] * 4) }
  }

  it('lists its clip names and mirrors the player: finished after 30 steps of a 4-frame 8 fps one-shot, not after 29', () => {
    const { sprite } = swingSprite()
    expect(sprite.clipNames).toEqual(['swing', 'stand'])
    sprite.play('swing')
    for (let step = 0; step < 29; step += 1) sprite.onUpdate(DT)
    expect(sprite.clipFinished).toBe(false)
    sprite.onUpdate(DT)
    expect(sprite.clipFinished).toBe(true)
  })

  it('keeps play(current) a no-op while the clip runs: the frame does not restart', () => {
    const { sprite, frame } = swingSprite()
    sprite.play('swing')
    for (let step = 0; step < 10; step += 1) sprite.onUpdate(DT)
    expect(frame()).toBe(1)
    sprite.play('swing')
    sprite.onUpdate(DT)
    expect(frame()).toBe(1)
  })

  it('restarts a finished clip on play(current): frame 0 again and clipFinished cleared', () => {
    const { sprite, frame } = swingSprite()
    sprite.play('swing')
    for (let step = 0; step < 30; step += 1) sprite.onUpdate(DT)
    expect(frame()).toBe(3)
    expect(sprite.clipFinished).toBe(true)
    sprite.play('swing')
    expect(sprite.clipFinished).toBe(false)
    sprite.onUpdate(DT)
    expect(frame()).toBe(0)
  })
})
