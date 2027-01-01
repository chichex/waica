// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import * as THREE from 'three/webgpu'
import { color as tslColor } from 'three/tsl'
import { Model } from './components/model.js'
import { createMatteView, MatteNodeMaterial, readModelMatte } from './model-matte.js'
import { SWAYED_POSITION } from './model-wind.js'
import { loadScene } from './scene.js'
import { meshesUnder, ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

it('normalizes matte strictly: only literal true enables it', () => {
  expect(readModelMatte(undefined)).toEqual({ matte: false, problem: null })
  expect(readModelMatte(false)).toEqual({ matte: false, problem: null })
  expect(readModelMatte(true)).toEqual({ matte: true, problem: null })
  expect(readModelMatte('true')).toEqual({ matte: false, problem: 'matte must be true or false' })
  expect(readModelMatte(1)).toEqual({ matte: false, problem: 'matte must be true or false' })
})

it('builds a live Lambert matte view without environment reflections and tracks live source edits', () => {
  const source = new THREE.MeshStandardNodeMaterial({
    color: 0x336699, side: THREE.DoubleSide, transparent: true, opacity: 0.5, vertexColors: true, alphaTest: 0.4,
  })
  const colorNode = tslColor(0x112233)
  source.colorNode = colorNode
  const view = createMatteView(source, true)
  expect(view).toBeInstanceOf(MatteNodeMaterial)
  expect(view).toBeInstanceOf(THREE.MeshLambertNodeMaterial)
  const matte = view as MatteNodeMaterial
  expect(matte.setupEnvironment()).toBeNull()
  expect(matte.color.getHex()).toBe(0x336699)
  expect(matte.side).toBe(THREE.DoubleSide)
  expect(matte.transparent).toBe(true)
  expect(matte.opacity).toBe(0.5)
  expect(matte.vertexColors).toBe(true)
  expect(matte.alphaTest).toBe(0.4)
  expect(matte.colorNode).toBe(colorNode)
  expect(matte.positionNode).toBe(SWAYED_POSITION)

  const before = matte.version
  source.color.setHex(0xaabbcc)
  source.needsUpdate = true
  expect(matte.color.getHex()).toBe(0xaabbcc)
  expect(matte.version).toBeGreaterThan(before)
  matte.dispose()
})

it('keeps the occlusion, the facets and the draw flags of its source, and leaves a material with its own output untouched', () => {
  const occlusion = new THREE.Texture()
  const source = new THREE.MeshStandardNodeMaterial({
    aoMap: occlusion, aoMapIntensity: 0.5, flatShading: true, fog: false, wireframe: true, visible: false,
    shadowSide: THREE.BackSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: 2,
  })
  const view = createMatteView(source, false) as MatteNodeMaterial
  const fields = ['aoMap', 'aoMapIntensity', 'flatShading', 'fog', 'wireframe', 'visible', 'shadowSide', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits']
  expect(fields.filter((field) => Reflect.get(view, field) !== Reflect.get(source, field))).toEqual([])
  const whole = Object.assign(new THREE.MeshStandardNodeMaterial(), { outputNode: tslColor(0xff0000) })
  expect(createMatteView(whole, false)).toBe(whole)
})

it('leaves a material with a custom fragmentNode untouched', () => {
  const custom = new THREE.MeshStandardNodeMaterial()
  custom.fragmentNode = tslColor(0xff0000)
  expect(createMatteView(custom, false)).toBe(custom)
})

it('draws a matte primitive with Lambert without environment and tracks live color updates', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { game } = await ready3dGame()
  loadScene(game, scene3d([
    { name: 'MatteBox', components: [{ type: 'Model', props: { shape: 'box', color: '#224466', matte: true } }] },
    { name: 'BadMatte', components: [{ type: 'Model', props: { shape: 'box', matte: 'yes' } }] },
  ]), registryOf({ Model }))
  const matteModel = defined(defined(game.find('MatteBox')).get(Model))
  expect(matteModel.matte).toBe(true)
  const meshes = meshesUnder(defined(matteModel.root))
  expect(meshes).toHaveLength(1)
  expect(meshes[0]?.material).toBeInstanceOf(MatteNodeMaterial)
  matteModel.color = 0x88aa22
  expect((meshes[0]?.material as MatteNodeMaterial).color.getHex()).toBe(0x88aa22)

  const badModel = defined(defined(game.find('BadMatte')).get(Model))
  expect(badModel.matte).toBe(false)
  const badMeshes = meshesUnder(defined(badModel.root))
  expect(badMeshes[0]?.material).toBeInstanceOf(THREE.MeshStandardNodeMaterial)
  expect(warn).toHaveBeenCalled()
})

const modelOf = (game: Awaited<ReturnType<typeof ready3dGame>>['game'], name: string): Model => defined(defined(game.find(name)).get(Model))

it('redresses a built Model when matte changes, in either direction, and frees the view it stops wearing', async () => {
  const { game } = await ready3dGame()
  loadScene(game, scene3d([
    { name: 'Plain', components: [{ type: 'Model', props: { shape: 'box' } }] },
    { name: 'Matte', components: [{ type: 'Model', props: { shape: 'box', matte: true } }] },
  ]), registryOf({ Model }))
  const plain = modelOf(game, 'Plain')
  const matte = modelOf(game, 'Matte')
  const worn = (model: Model): THREE.Material => defined(meshesUnder(defined(model.root))[0]).material as THREE.Material
  const view = worn(matte)
  let freed = false
  view.addEventListener('dispose', () => { freed = true })

  // What the editor's Inspector does for a ticked or cleared checkbox.
  Reflect.set(plain, 'matte', true)
  Reflect.set(matte, 'matte', false)

  expect(plain.matte).toBe(true)
  expect(worn(plain)).toBeInstanceOf(MatteNodeMaterial)
  expect(matte.matte).toBe(false)
  expect(worn(matte)).not.toBeInstanceOf(MatteNodeMaterial)
  expect(freed).toBe(true)
  game.dispose()
})

it('keeps one matte view per mesh that is drawn when the copies of a Model are rebuilt', async () => {
  const { game } = await ready3dGame()
  loadScene(game, scene3d([
    { name: 'Posts', components: [{ type: 'Model', props: { shape: 'box', matte: true, copies: '0 0 0 0 0 0 1 1 1;2 0 0 0 0 0 1 1 1' } }] },
  ]), registryOf({ Model }))
  const model = modelOf(game, 'Posts')
  const views = (): THREE.Material[] => meshesUnder(defined(model.root)).map((mesh) => mesh.material as THREE.Material)
  const first = views()
  const freed = new Set<THREE.Material>()
  for (const view of first) view.addEventListener('dispose', () => freed.add(view))

  for (let step = 1; step <= 5; step += 1) model.size = 1 + step / 10

  // The mesh the camera draws and the one of the shadow maps: the views of the meshes they replaced are freed.
  expect(views()).toHaveLength(2)
  expect(views().every((view) => view instanceof MatteNodeMaterial && !first.includes(view))).toBe(true)
  expect(freed.size).toBe(first.length)
  game.dispose()
})
