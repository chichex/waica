// @vitest-environment happy-dom
// What a reflection draws (issue #553, ADR 0091), with three's own reflector() over the fake renderer.
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { gray16, groundEntity, pngResponse } from './assets/test-heightmap.js'
import { Model } from './components/model.js'
import { ParticleEmitter3D } from './components/particle-emitter-3d.js'
import { particleCorner } from './components/test-particle-emitter.js'
import { PointLight } from './components/point-light.js'
import { createReflection3d, type Reflection3d } from './reflection-3d.js'
import { adoptBackgroundColor } from './render-output.js'
import { loadScene, type SceneEntityJson } from './scene.js'
import { BACKDROP, boxAt, drawnNames, flameAt, nameOf, puddle, REFLECTION_REGISTRY, reflectionStage, reflectionsIn, type Render, type ReflectionStage, type StageOptions } from './test-reflection-3d.js'
import { meshesUnder, ready3dGame, use3dTestEnvironment } from './test-game-3d.js'
import { renderFrame, stepFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

const YARD = [puddle(), boxAt('Hero', 0), boxAt('Sword', 1), boxAt('Grass', -1)]
const TORCH: SceneEntityJson = { name: 'Torch', position: [3, 2, 0], components: [{ type: 'PointLight', props: {} }] }
const BELOW: StageOptions = { camera: { kind: 'perspective', position: [0, -5, 10], target: [0, 0, 0], fov: 60 } }

interface Yard extends ReflectionStage {
  readonly reflection: Reflection3d
}

/** A yard whose puddle reflects the entities of these names, or everything without them. */
async function yard(chosen?: string[], entities: SceneEntityJson[] = YARD, options: StageOptions = {}): Promise<Yard> {
  const stage = await reflectionStage(entities, options)
  const reflection = createReflection3d(stage.game, stage.entity('Puddle'), chosen?.map((name) => stage.entity(name)))
  return { ...stage, reflection }
}

const counted = (place: Yard): number => reflectionsIn(place.frame()).length

it('draws the chosen entities over the background, and no other', async () => {
  const place = await yard(['Hero'])

  const [render] = reflectionsIn(place.frame())

  expect(drawnNames(place.game, defined(render))).toEqual(['Hero'])
  expect(defined(render).drawn).toContain(BACKDROP)
})

it('draws what hangs from a chosen entity, also what was hung from it after it was chosen', async () => {
  const place = await yard(['Hero'])
  place.entity('Sword').attach(place.entity('Hero'))
  expect(place.reflected()).toEqual(['Hero', 'Sword'])

  const shield = place.game.spawn('Shield')
  shield.add(Model, { shape: 'box' })
  shield.position.set(0, 1, 0)
  shield.attach(place.entity('Sword'))

  expect(place.reflected()).toEqual(['Hero', 'Shield', 'Sword'])
})

it('takes an entity added later, and lets go of one removed', async () => {
  const place = await yard(['Hero'])

  place.reflection.add(place.entity('Grass'))
  expect(place.reflected()).toEqual(['Grass', 'Hero'])
  place.reflection.remove(place.entity('Hero'))
  expect(place.reflected()).toEqual(['Grass'])
})

it('draws no entity with an empty choice, also one emptied by the death of the chosen', async () => {
  const place = await yard(['Hero'])

  place.entity('Hero').destroy()

  expect(place.reflected(stepFrame)).toEqual([])
  const [render] = reflectionsIn(place.frame())
  expect(defined(render).drawn).toEqual([BACKDROP])
})

it('draws everything but its own surface with no choice, where remove does nothing', async () => {
  const place = await yard()

  place.reflection.remove(place.entity('Grass'))

  expect(place.reflected()).toEqual(['Grass', 'Hero', 'Sword'])
})

it('starts a choice with the first entity added to a reflection of everything', async () => {
  const place = await yard()

  place.reflection.add(place.entity('Sword'))

  expect(place.reflected()).toEqual(['Sword'])
})

it('keeps the choice of each reflection apart', async () => {
  const place = await yard(['Hero'], [...YARD, puddle('Mirror')])
  createReflection3d(place.game, place.entity('Mirror'), [place.entity('Grass')])

  const renders = reflectionsIn(place.frame()).map((render) => drawnNames(place.game, render))

  expect(renders).toEqual([['Hero'], ['Grass']])
})

it('draws the ground of heights of a child of a chosen entity', async () => {
  const bytes = await gray16([[65535, 65535], [65535, 65535]])
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(pngResponse(bytes))))
  const place = await yard(['Hero'], [...YARD, groundEntity('Hill', { maxHeight: 0.5 })])
  await place.game.assets.ready()
  await vi.waitFor(() => expect(meshesUnder(defined(place.entity('Hill').get(Model)?.root))).toHaveLength(1))
  expect(place.reflected()).toEqual(['Hero'])

  place.entity('Hill').attach(place.entity('Hero'))

  expect(place.reflected()).toEqual(['Hero', 'Hill'])
})

it('passes a render nested in its own, from another camera, as it is', async () => {
  const other = new THREE.Scene()
  const inner = Object.assign(new THREE.Mesh(), { name: 'Prefiltered', frustumCulled: false })
  other.add(inner)
  const cube = new THREE.PerspectiveCamera()
  const place: Yard = await yard(['Hero'], YARD, {
    look: (object, render) => {
      if (render.target?.stencilBuffer && nameOf(place.game, object) === 'Hero') place.renderer.render(other, cube)
    },
  })

  const nested = place.frame().filter((render) => render.scene === other)

  expect(nested[0]?.drawn).toContain(inner)
})

it('reaches the chosen with the lights of entities left out, by the layers that the camera of the game has now', async () => {
  const place = await yard(['Hero'], [...YARD, TORCH])
  place.frame()
  place.game.camera.layers.enable(3)
  const layers = (): number[] => {
    const masks: number[] = []
    place.game.scene.traverse((object) => masks.push(object.layers.mask))
    return masks
  }
  const before = layers()

  const [render] = reflectionsIn(place.frame())

  const light = defined(place.entity('Torch').get(PointLight)?.light)
  const camera = defined(render).camera
  expect(camera).not.toBe(place.game.camera)
  expect(camera.layers.mask).toBe(place.game.camera.layers.mask)
  expect(light.visible && light.layers.test(camera.layers)).toBe(true)
  expect(layers()).toEqual(before)
})

it('is drawn once in each frame that has its surface in view', async () => {
  const place = await yard()

  expect([counted(place), counted(place), reflectionsIn(place.frame(stepFrame)).length]).toEqual([1, 1, 1])
})

it.each<[string, (place: Yard) => void]>([
  ['is out of view', (place) => { place.entity('Puddle').position.x = 500 }],
  ['is hidden', (place) => { place.entity('Puddle').node.visible = false }],
  ['is seen from behind', (place) => { place.entity('Puddle').position.y = 8 }],
  ['was destroyed in this same frame', (place) => { place.entity('Puddle').destroy() }],
])('draws nothing while its surface %s', async (_name, change) => {
  const place = await yard()
  expect(counted(place)).toBe(1)

  change(place)

  expect([counted(place), counted(place)]).toEqual([0, 0])
})

it('draws nothing when its surface was never seen from the front', async () => {
  const place = await yard(undefined, YARD, BELOW)

  expect([counted(place), counted(place)]).toEqual([0, 0])
})

it.each([
  ['one copy in view', '0 0 0 0 0 0 1 1 1;500 0 0 0 0 0 1 1 1', 1],
  ['every copy out of view', '500 0 0 0 0 0 1 1 1;510 0 0 0 0 0 1 1 1', 0],
])('takes a surface of copies with %s, from the first frame', async (_name, copies, drawn) => {
  const place = await yard(undefined, [puddle('Puddle', { copies }), boxAt('Hero', 0)])

  expect(counted(place)).toBe(drawn)
})

it('leaves the background of the picture as the canvas stores it, and reads the same color in linear values', async () => {
  const place = await yard()
  const canvas = place.game.scene.background
  const linear = new THREE.Color()
  adoptBackgroundColor(linear, canvas as THREE.Color)

  const renders = place.frame()

  const [mirrored] = reflectionsIn(renders)
  expect(mirrored?.background).toEqual(linear)
  expect(renders.find((render) => render.camera === place.game.camera)?.background).toBe(canvas)
  expect(place.game.scene.background).toBe(canvas)
})

it('is drawn no more once disposed, frees its targets and has its node read the empty texture, however often', async () => {
  const place = await yard(['Hero'], [...YARD, puddle('Mirror')])
  const empty = place.reflection.node.value
  createReflection3d(place.game, place.entity('Mirror'), [place.entity('Grass')])
  const [first] = reflectionsIn(place.frame())
  let freed = 0
  defined(first?.target).addEventListener('dispose', () => { freed += 1 })

  place.reflection.dispose()
  place.reflection.dispose()

  expect(place.reflected()).toEqual(['Grass'])
  expect(place.reflection.node.value).toBe(empty)
  expect(freed).toBe(1)
  expect(place.entity('Puddle').node.children.map(({ name }) => name)).not.toContain('waica:reflection')
})

it('keeps the other reflections when one ends with its surface, and frees them all with the scene', async () => {
  const place = await yard(['Hero'], [...YARD, puddle('Mirror')])
  const mirror = createReflection3d(place.game, place.entity('Mirror'), [place.entity('Grass')])

  place.entity('Puddle').destroy()
  expect(place.reflected(stepFrame)).toEqual(['Grass'])
  const [render] = reflectionsIn(place.frame())
  let freed = 0
  defined(render?.target).addEventListener('dispose', () => { freed += 1 })
  place.game.unloadScene()

  expect(freed).toBe(1)
  expect(mirror.node.value).not.toBe(render?.target?.texture)
})

it('warns once of a surface with no Model, at its first draw', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const place = await yard()
  createReflection3d(place.game, place.game.spawn('Bare'))
  expect(warn).not.toHaveBeenCalled()

  place.frame()
  place.frame()

  expect(warn.mock.calls).toEqual([['[waica] "Bare": a reflection needs a surface with a Model; it reflects nothing without one']])
})

it('warns once of a scene that is not 3D', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { game } = await ready3dGame()
  loadScene(game, { waicaScene: 3, entities: [] }, REFLECTION_REGISTRY)

  createReflection3d(game, game.spawn('Puddle'))
  renderFrame(game)
  renderFrame(game)

  expect(warn.mock.calls).toEqual([['[waica] "Puddle": a reflection needs a 3D scene; it is ignored']])
})

it('has its node read an empty texture while it is drawn, and the drawing after it', async () => {
  const read: { render: Render; texture: THREE.Texture }[] = []
  const place: Yard = await yard(undefined, YARD, {
    look: (_object, render) => {
      if (render.target?.stencilBuffer) read.push({ render, texture: place.reflection.node.value })
    },
  })
  const material = new THREE.MeshBasicNodeMaterial()
  material.colorNode = place.reflection.node
  place.entity('Grass').get(Model)?.setMaterial(material)

  const [mirrored] = reflectionsIn(place.frame())

  expect(read.length).toBeGreaterThan(0)
  for (const { render, texture } of read) expect(texture).not.toBe(render.target?.texture)
  expect(new Set(read.map(({ texture }) => texture)).size).toBe(1)
  expect(place.reflection.node.value).toBe(mirrored?.target?.texture)
})

type Quads = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>

const EMBERS = [puddle(), boxAt('Hero', 0), flameAt('Torch', -2), flameAt('Smoke', 2)]

const rounded = (direction: THREE.Vector3): number[] => direction.toArray().map((value) => Math.round(value * 1000) / 1000)

/** The upward edge of the one quad of a mesh, as it is now, and the upward direction of a camera. */
const upward = (mesh: Quads): number[] => rounded(particleCorner(mesh, 0, 3).sub(particleCorner(mesh, 0, 0)).normalize())
const upOf = (camera: THREE.Camera): number[] => rounded(new THREE.Vector3(0, 1, 0).transformDirection(camera.matrixWorld))

interface FlameDraw {
  readonly name: string
  readonly mirrored: boolean
  readonly up: number[]
  readonly camera: number[]
}

/** The yard with two emitters after their first step, and what each draw of their particles showed since. */
async function embers(chosen: string[]): Promise<{ place: Yard; drawn: FlameDraw[] }> {
  const drawn: FlameDraw[] = []
  const place: Yard = await yard(chosen, EMBERS, {
    look: (object, render) => {
      const name = nameOf(place.game, object)
      if (name !== 'Torch' && name !== 'Smoke') return
      drawn.push({ name, mirrored: render.target?.stencilBuffer === true, up: upward(object as Quads), camera: upOf(render.camera) })
    },
  })
  place.frame(stepFrame)
  drawn.length = 0
  return { place, drawn }
}

it('turns the particles of a chosen emitter to the mirrored camera, and back to the game’s for the picture', async () => {
  const { place, drawn } = await embers(['Torch'])

  place.frame()

  expect(drawn.map(({ name, mirrored }) => [name, mirrored])).toEqual([['Torch', true], ['Torch', false], ['Smoke', false]])
  for (const { up, camera } of drawn) expect(up).toEqual(camera)
  expect(drawn[0]?.up).not.toEqual(drawn[1]?.up)
  const mesh = defined(place.entity('Torch').get(ParticleEmitter3D)?.particleMesh) as Quads
  expect(upward(mesh)).toEqual(upOf(place.game.camera))
})

it('draws the flame of a child of a chosen entity', async () => {
  const { place } = await embers(['Hero'])
  expect(place.reflected()).toEqual(['Hero'])

  place.entity('Torch').attach(place.entity('Hero'))

  expect(place.reflected()).toEqual(['Hero', 'Torch'])
})
