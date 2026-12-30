// @vitest-environment happy-dom
import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssetLoader } from '../assets/asset-loader'
import { FakeTextureBackend } from '../assets/test-helpers'
import type { Entity } from '../entity'
import type { Game } from '../game'
import { Sprite } from './sprite'
import { unbatchedGame } from '../test-sprite-batches'
import { defined } from '../test-support'

type Mesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>

function texturedSprite(props: Partial<Sprite> = {}): Sprite {
  return Object.assign(new Sprite(), { texture: '/hero.png', ...props })
}

/** A Game with batching off over a fake backend. */
function makeGame(): { game: Game; backend: FakeTextureBackend } {
  const backend = new FakeTextureBackend()
  return { game: unbatchedGame(new AssetLoader({ backend })), backend }
}

function mount(sprite: Sprite, game: unknown): Mesh {
  const added: unknown[] = []
  sprite.entity = { node: { add: (child: unknown) => added.push(child) } } as unknown as Entity
  sprite.game = game as Game
  sprite.onReady()
  return added[0] as Mesh
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Sprite placement characterization', () => {
  it('pins the default-anchor quad at its offsets with its declared size', () => {
    const sprite = new Sprite()
    sprite.width = 2
    sprite.height = 4
    sprite.offsetX = 3
    sprite.offsetY = -2

    const mesh = mount(sprite, {})

    expect(mesh.position.toArray()).toEqual([3, -2, 0])
    expect(mesh.scale.toArray()).toEqual([2, 4, 1])
  })

  it('places the quad from a declared bottom anchor reactively', () => {
    const sprite = new Sprite()
    sprite.width = 2
    sprite.height = 2
    const mesh = mount(sprite, {})

    sprite.anchorY = 0

    expect(mesh.position.toArray()).toEqual([0, 1, 0])
    expect(mesh.scale.toArray()).toEqual([2, 2, 1])
  })
})

describe('Sprite textures through game.assets with batching off (CA-5)', () => {
  it('requests its texture once and shows it over a white colour, with nearest filters under pixelArt and linear ones without (issue #428)', () => {
    const { game, backend } = makeGame()

    const pixelArt = mount(texturedSprite({ pixelArt: true, color: 0x123456 }), game).material
    const smooth = mount(texturedSprite(), game).material

    expect(backend.loadCalls).toEqual(['/hero.png'])
    expect(pixelArt.color.getHex()).toBe(0xffffff)
    expect(pixelArt.map).toMatchObject({ magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter })
    expect(smooth.map).toMatchObject({ magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter })
    expect(smooth.map?.source).toBe(pixelArt.map?.source)
  })

  it('never touches game.assets without a texture and keeps its flat colour', () => {
    const { game, backend } = makeGame()

    const mesh = mount(texturedSprite({ texture: '', color: 0x123456 }), game)

    expect(backend.loadCalls).toEqual([])
    expect(mesh.material.map).toBeNull()
    expect(mesh.material.color.getHex()).toBe(0x123456)
  })

  it('shares its texture with the next sprite of the image, and only the last one to go frees it, never the cached base (issue #428)', () => {
    const { game } = makeGame()
    const [first, second] = [texturedSprite(), texturedSprite()]
    const [{ material }, other] = [mount(first, game), mount(second, game)]
    const shared = defined(material.map)
    expect(other.material.map).toBe(shared)
    const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose')

    first.onDestroy()
    expect(dispose).not.toHaveBeenCalled()

    second.onDestroy()
    second.onDestroy()
    expect(dispose.mock.instances).toEqual([shared])
  })
})

describe('Sprite failure rule (CA-4)', () => {
  it('drops a texture that fails to load and renders its flat colour again', async () => {
    const { game, backend } = makeGame()
    backend.failUrl('/missing.png')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const sprite = texturedSprite({ texture: '/missing.png', color: 0x123456 })

    const mesh = mount(sprite, game)
    const shared = mesh.material.map
    expect(shared).toBeInstanceOf(THREE.Texture)
    const dispose = vi.spyOn(defined(shared), 'dispose')
    const versionBefore = mesh.material.version
    expect(mesh.material.color.getHex()).toBe(0xffffff)

    await game.assets.ready()

    expect(mesh.material.map).toBeNull()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(mesh.material.color.getHex()).toBe(0x123456)
    expect(mesh.material.version).toBeGreaterThan(versionBefore)
    // The texture is gone from the material, so onDestroy has nothing left to give back.
    sprite.onDestroy()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('ignores a failure that lands after onDestroy', async () => {
    const { game, backend } = makeGame()
    backend.hold('/missing.png')
    backend.failUrl('/missing.png')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const sprite = texturedSprite({ texture: '/missing.png', color: 0x123456 })
    const mesh = mount(sprite, game)
    const dispose = vi.spyOn(defined(mesh.material.map), 'dispose')

    sprite.onDestroy()
    backend.release('/missing.png')
    await game.assets.ready()

    expect(dispose).toHaveBeenCalledTimes(1)
    expect(mesh.material.color.getHex()).toBe(0xffffff)
  })
})
