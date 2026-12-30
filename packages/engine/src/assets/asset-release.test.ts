// AssetLoader.release() on its own (issue #409): the count of live clones, the
// cache entry and the counters. With a Game's sprites: game-release.test.ts.
import * as THREE from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'
import { AssetLoader } from './asset-loader.js'
import { FakeModelBackend, FakeTextureBackend, flush } from './test-helpers.js'
import { match } from '../test-support.js'

const CRATE = '/crate.png'

function make(resolveAsset?: (uri: string) => string): { loader: AssetLoader; backend: FakeTextureBackend; models: FakeModelBackend } {
  const backend = new FakeTextureBackend()
  const models = new FakeModelBackend()
  return { loader: new AssetLoader({ backend, models, resolveAsset }), backend, models }
}

const spyWarn = () => vi.spyOn(console, 'warn').mockImplementation(() => {})

afterEach(() => {
  vi.restoreAllMocks()
})

it('disposes the base of an unused image once and loads it again when it is asked for again', async () => {
  const { loader, backend } = make()
  const warn = spyWarn()
  const clone = loader.texture(CRATE).texture
  await loader.ready()
  clone.dispose()
  const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose')

  loader.release([CRATE])
  loader.release([CRATE])

  expect(dispose).toHaveBeenCalledTimes(1)
  expect((dispose.mock.instances[0] as THREE.Texture).source).toBe(clone.source)
  const again = loader.texture(CRATE)
  await expect(again.settled).resolves.toBe('loaded')
  expect(backend.loadCalls).toEqual([CRATE, CRATE])
  expect(again.texture.source).not.toBe(clone.source)
  expect(warn).not.toHaveBeenCalled()
})

it('keeps an image a live clone still uses, warns, and leaves nothing pending for when the clone goes', async () => {
  const { loader, backend } = make()
  const warn = spyWarn()
  const clone = loader.texture(CRATE).texture
  await loader.ready()
  const dispose = vi.spyOn(THREE.Texture.prototype, 'dispose')

  loader.release([CRATE])

  expect(warn).toHaveBeenCalledTimes(1)
  expect(warn).toHaveBeenCalledWith(match.stringContaining(`"${CRATE}" is still in use`))
  expect(dispose).not.toHaveBeenCalled()

  clone.dispose()
  await flush()
  // Only the clone went: the image is still cached until release() is called again.
  expect(dispose).toHaveBeenCalledTimes(1)
  await loader.preload([CRATE])
  expect(backend.loadCalls).toEqual([CRATE])

  loader.release([CRATE])
  await loader.preload([CRATE])
  expect(backend.loadCalls).toEqual([CRATE, CRATE])
  expect(warn).toHaveBeenCalledTimes(1)
})

it('counts a clone disposed twice as one', async () => {
  const { loader, backend } = make()
  const warn = spyWarn()
  const first = loader.texture(CRATE).texture
  const second = loader.texture(CRATE).texture
  await loader.ready()
  first.dispose()
  first.dispose()

  loader.release([CRATE])
  expect(warn).toHaveBeenCalledTimes(1)

  second.dispose()
  loader.release([CRATE])
  await loader.preload([CRATE])
  expect(warn).toHaveBeenCalledTimes(1)
  expect(backend.loadCalls).toEqual([CRATE, CRATE])
})

it('releases a load in flight: pending goes down, its late image lands nowhere and a new request starts over', async () => {
  const { loader, backend } = make()
  backend.hold(CRATE)
  const preloaded = loader.preload([CRATE])
  expect(loader.status).toEqual({ pending: 1, loaded: 0, failed: 0 })

  loader.release([CRATE])
  expect(loader.status).toEqual({ pending: 0, loaded: 0, failed: 0 })
  await loader.ready()

  const again = loader.preload([CRATE])
  expect(loader.status).toEqual({ pending: 1, loaded: 0, failed: 0 })
  backend.release(CRATE)
  await Promise.all([preloaded, again])
  expect(backend.loadCalls).toEqual([CRATE, CRATE])
  // The released load settled too, and counted nothing.
  expect(loader.status).toEqual({ pending: 0, loaded: 1, failed: 0 })
})

it('lets a ready() already waiting go when the load it waits for is released, though that image never arrives', async () => {
  const { loader, backend } = make()
  backend.hold(CRATE)
  backend.hold('/other.png')
  for (const url of [CRATE, '/other.png']) loader.texture(url).texture.dispose()
  let ready = false
  const waiting = loader.ready().then(() => {
    ready = true
  })

  loader.release([CRATE])
  await flush()
  // The other image is still pending.
  expect(ready).toBe(false)

  backend.release('/other.png')
  await waiting
  expect(loader.status).toEqual({ pending: 0, loaded: 1, failed: 0 })
})

it('keeps loaded and failed growing: releasing takes nothing away and a new load counts again', async () => {
  const { loader, backend } = make()
  const warn = spyWarn()
  backend.failUrl('/missing.png')
  await loader.preload([CRATE, '/missing.png'])
  expect(loader.status).toEqual({ pending: 0, loaded: 1, failed: 1 })

  loader.release([CRATE, '/missing.png'])
  expect(loader.status).toEqual({ pending: 0, loaded: 1, failed: 1 })

  // A failed image is retried only after its release, and warns again.
  await loader.preload([CRATE, '/missing.png'])
  expect(loader.status).toEqual({ pending: 0, loaded: 2, failed: 2 })
  expect(warn).toHaveBeenCalledTimes(2)
})

it('resolves each uri as preload() does and ignores one never asked for', async () => {
  const { loader, backend } = make((uri) => (uri.startsWith('waica:') ? `/art/${uri.slice('waica:'.length)}.png` : uri))
  const warn = spyWarn()
  await loader.preload(['waica:tree'])

  loader.release(['waica:tree', '/never-asked.png'])
  await loader.preload(['/art/tree.png'])

  expect(backend.loadCalls).toEqual(['/art/tree.png', '/art/tree.png'])
  expect(warn).not.toHaveBeenCalled()
})

it.each(['prepare', 'release'] as const)('%s() ignores a model with a warning and leaves the model cache alone', async (method) => {
  const { loader, backend, models } = make((uri) => (uri === 'waica:hero.gltf' ? 'blob:hero' : uri))
  const warn = spyWarn()
  await loader.preload(['/knight.glb', 'waica:hero.gltf'])

  if (method === 'prepare') await loader.prepare(['/knight.glb', 'waica:hero.gltf'], { pixelArt: true })
  else loader.release(['/knight.glb', 'waica:hero.gltf'])

  expect(warn.mock.calls).toEqual([
    [`[waica] assets: ${method}() takes images only; ignoring the model "/knight.glb"`],
    [`[waica] assets: ${method}() takes images only; ignoring the model "waica:hero.gltf"`],
  ])
  await loader.preload(['/knight.glb', 'waica:hero.gltf'])
  expect(models.loadCalls).toEqual(['/knight.glb', 'blob:hero'])
  expect(backend.loadCalls).toEqual([])
})
