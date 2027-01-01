import * as THREE from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'
import { AssetLoader } from './asset-loader.js'
import { pngResponse, weightPng } from './test-heightmap.js'
import { FakeTextureBackend } from './test-helpers.js'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('shares a linear weight map separately from a decorative image, ignoring imported alpha', async () => {
  const bytes = await weightPng({ alpha: true, pixel: [64, 128, 255, 0] })
  const fetch = vi.fn(() => Promise.resolve(pngResponse(bytes)))
  vi.stubGlobal('fetch', fetch)
  const backend = new FakeTextureBackend()
  const assets = new AssetLoader({ backend })
  const first = assets.weightMap('/paint.png').texture
  const second = assets.weightMap('./paint.png').texture
  const image = assets.texture('/paint.png').texture
  await assets.ready()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(backend.loadCalls).toEqual(['/paint.png'])
  expect(first.source).toBe(second.source)
  expect(first.source).not.toBe(image.source)
  const half = (value: number) => THREE.DataUtils.toHalfFloat(value)
  const pixel = [half(64 / 255), half(128 / 255), half(1), half(1)]
  expect(first).toMatchObject({ image: { data: new Uint16Array([...pixel, ...pixel, ...pixel, ...pixel]) } })
  first.dispose()
  second.dispose()
  image.dispose()
  assets.dispose()
})

function stalledMap(prefix?: Uint8Array<ArrayBuffer>) {
  const abort = vi.fn()
  vi.stubGlobal('fetch', vi.fn((_url: string, { signal }: { signal: AbortSignal }) => {
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      if (prefix) controller.enqueue(prefix)
      signal.addEventListener('abort', () => { abort(); controller.error(new Error('aborted')) }, { once: true })
    } })
    return Promise.resolve(new Response(stream))
  }))
  return abort
}

it('settles a download with all scanlines but no IEND at the deadline', async () => {
  const bytes = await weightPng()
  vi.useFakeTimers()
  const abort = stalledMap(bytes.slice(0, -12))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const assets = new AssetLoader()
  const map = assets.weightMap('/paint.png')
  const ready = assets.ready()
  await vi.advanceTimersByTimeAsync(14_999)
  expect(assets.status.pending).toBe(1)
  await vi.advanceTimersByTimeAsync(1)
  await ready
  expect(abort).toHaveBeenCalledTimes(1)
  expect(warn).toHaveBeenCalledTimes(1)
  expect(assets.status).toEqual({ pending: 0, loaded: 0, failed: 1 })
  await expect(map.settled).resolves.toBe('failed')
  map.texture.dispose()
  assets.dispose()
})

it.each(['release', 'dispose'] as const)('cancels an unfinished weight map on cache %s, not clone disposal', async (operation) => {
  const abort = stalledMap()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const assets = new AssetLoader({ resolveAsset: (ref) => ref === 'public/paint.png' ? 'blob:paint' : ref })
  const handle = assets.weightMap('/paint.png')
  const ready = assets.ready()
  expect(assets.status.pending).toBe(1)
  handle.texture.dispose()
  expect(abort).not.toHaveBeenCalled()
  if (operation === 'release') assets.release(['./paint.png'])
  else assets.dispose()
  await ready
  await expect(handle.settled).resolves.toBe('failed')
  expect(abort).toHaveBeenCalledTimes(1)
  expect(warn).not.toHaveBeenCalled()
  expect(assets.status.pending).toBe(0)
  assets.dispose()
})
