// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'

/** The decoders imported so far, in order. */
const { imported } = vi.hoisted(() => ({ imported: [] as string[] }))
vi.mock('three/addons/loaders/DRACOLoader.js', (importOriginal) => {
  imported.push('draco')
  return importOriginal()
})
vi.mock('three/addons/libs/meshopt_decoder.module.js', (importOriginal) => {
  imported.push('meshopt')
  return importOriginal()
})

import { serveRig } from '../test-rig.js'
import { GltfModelBackend } from './model-backend.js'
import { COMPRESSED_RIG_FILES, stubDracoWorker } from './test-compressed-rigs.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('imports no decoder for a plain glb, and for a compressed one only its own (issue #477)', async () => {
  serveRig(COMPRESSED_RIG_FILES)
  stubDracoWorker()
  const backend = new GltfModelBackend()

  await backend.load('/rig.glb')
  expect(imported).toEqual([])

  await backend.load('/rig-meshopt.glb')
  expect(imported).toEqual(['meshopt'])

  await backend.load('/rig-draco.glb')
  expect(imported).toEqual(['meshopt', 'draco'])

  // A second Game shares both.
  await new GltfModelBackend().load('/rig-draco.glb')
  expect(imported).toEqual(['meshopt', 'draco'])
})

it('asks for the files of Draco again after one of them failed to arrive', async () => {
  // A page of its own, where no Draco file was decoded yet.
  vi.resetModules()
  const page = await import('./model-backend.js')
  const backend = new page.GltfModelBackend()
  stubDracoWorker()

  serveRig({ '/rig-draco.glb': COMPRESSED_RIG_FILES['/rig-draco.glb'], '/draco_wasm_wrapper.js': COMPRESSED_RIG_FILES['/draco_wasm_wrapper.js'] })
  await expect(backend.load('/rig-draco.glb')).rejects.toThrow('404')

  serveRig(COMPRESSED_RIG_FILES)
  const { animations } = await backend.load('/rig-draco.glb')
  expect(animations.map(({ name }) => name)).toEqual(['idle', 'walk', 'jump'])
})
