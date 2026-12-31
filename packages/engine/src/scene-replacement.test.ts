// @vitest-environment happy-dom
// What a scene that takes the place of another keeps on the GPU, and when the rest is freed (issue #410).
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import { AnimatedSprite } from './components/animated-sprite.js'
import { ParticleEmitter } from './components/particle-emitter.js'
import { Tilemap } from './components/tilemap.js'
import type { Game } from './game.js'
import { loadScene, type SceneJson, type SceneRegistry } from './scene.js'
import { REPLACED_SCENE_STEPS } from './sprite-batches.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import {
  animatedEntity,
  basic,
  makeGame,
  meshes,
  onlyRun,
  readyGame,
  REGISTRY,
  renderFrame,
  runMeshes,
  scene,
  spriteEntity,
  stepFrame,
  useSpriteBatchTestEnvironment,
  type BasicMaterial,
} from './test-sprite-batches.js'
import { defined } from './test-support.js'

useSpriteBatchTestEnvironment()

/** A component of the game's own that fails when its scene is unloaded. */
class Faulty extends Component {
  static override componentName = 'Faulty'
  override onDestroy(): void {
    throw new Error('faulty onDestroy')
  }
}

const COMPONENTS: SceneRegistry = { components: { ...REGISTRY.components, ParticleEmitter, Tilemap, Faulty } }

/** The entities of a level() whose image no other level has. */
const OWN = ['Hero', 'Ground', 'Dust']
const ALL = ['Shared', ...OWN]

/** A Sprite, a Tilemap and an emitter, each with an image of this level alone, beside a Sprite whose image every level has. */
function level(name: string, render?: SceneJson['render']): SceneJson {
  return scene([
    spriteEntity('Shared', { texture: '/shared.png' }),
    spriteEntity('Hero', { texture: `/${name}/hero.png`, layer: 1 }),
    { name: 'Ground', components: [{ type: 'Tilemap', props: { texture: `/${name}/ground.png`, cells: [0] } }] },
    { name: 'Dust', components: [{ type: 'ParticleEmitter', props: { texture: `/${name}/dust.png`, rate: 60 } }] },
  ], render)
}

/** Loads a scene, over the live one if there is any, and waits for its images. */
async function enter(game: Game, json: SceneJson): Promise<void> {
  loadScene(game, json, COMPONENTS)
  await game.assets.ready()
}

/** Runs and draws `steps` frames of one Simulation Step. */
function play(game: Game, steps: number): void {
  for (let step = 0; step < steps; step += 1) stepFrame(game)
}

/** The material an entity draws with: its own, or its Sprite Batch's. */
function materialOf(game: Game, name: string): BasicMaterial {
  const { node } = defined(game.find(name), name)
  const found = meshes(game).find(({ mesh: { parent } }) =>
    // The particles hang from the scene itself, and a Tilemap's mesh from its Grid Frame.
    name === 'Dust' ? parent === game.scene : parent === node || parent?.parent === node)
  return basic(defined(found, `${name}'s mesh`).mesh.material)
}

/** Every disposal, from now on, of the material and the image each of `names` draws now. */
function watchDisposals(game: Game, names: readonly string[]): string[] {
  const disposed: string[] = []
  for (const name of names) {
    const material = materialOf(game, name)
    material.addEventListener('dispose', () => disposed.push(`${name} material`))
    defined(material.map, `${name}'s image`).addEventListener('dispose', () => disposed.push(`${name} image`))
  }
  return disposed
}

function sorted(names: readonly string[]): string[] {
  return [...names].sort((a, b) => a.localeCompare(b))
}

/** What watchDisposals() holds, sorted, once all of `names` was disposed, each part once. */
function allOf(names: readonly string[]): string[] {
  return sorted(names.flatMap((name) => [`${name} material`, `${name} image`]))
}

it.each([true, false])('frees what only the old scene showed once the new one has run 60 steps, with render.batch %s', async (batch) => {
  const game = await readyGame()
  await enter(game, level('old', { batch }))
  play(game, 2)
  const old = watchDisposals(game, ALL)
  const image = materialOf(game, 'Shared').map

  await enter(game, level('new', { batch }))
  const live = watchDisposals(game, ALL)
  expect(materialOf(game, 'Shared').map).toBe(image)
  play(game, REPLACED_SCENE_STEPS - 1)
  expect(old).toEqual([])
  play(game, 1)

  // A batched Sprite draws with the very material of the old one, a mesh of its own only with its image.
  expect(sorted(old)).toEqual(sorted([...allOf(OWN), ...(batch ? [] : ['Shared material'])]))
  play(game, REPLACED_SCENE_STEPS)
  expect(live).toEqual([])
  game.dispose()
})

it('draws the new scene with the run meshes of the old one, and frees those it has no use for', async () => {
  const game = await readyGame()
  const hero = (name: string, layer: number) => spriteEntity(name, { texture: '/hero.png', layer })
  // The Sprite in between splits the two heroes into two runs.
  await enter(game, scene([hero('Front', 2), spriteEntity('Between', { layer: 1 }), hero('Back', 0)]))
  play(game, 1)
  const material = materialOf(game, 'Back')
  const [kept, dropped] = runMeshes(game).filter((run) => run.material === material)
  const disposeDropped = vi.spyOn(defined(dropped), 'dispose')

  await enter(game, scene([hero('Alone', 0)]))
  play(game, REPLACED_SCENE_STEPS - 1)
  expect(onlyRun(game)).toBe(kept)
  expect(disposeDropped).not.toHaveBeenCalled()
  play(game, 1)

  expect(onlyRun(game)).toBe(kept)
  expect(disposeDropped).toHaveBeenCalledTimes(1)
  game.dispose()
})

it('keeps an image the new scene drew and has no sprite of any more, until that scene ends', async () => {
  const game = await readyGame()
  await enter(game, level('old'))
  play(game, 2)
  await enter(game, level('new'))
  play(game, 1)
  const hero = watchDisposals(game, ['Hero'])

  defined(game.find('Hero')).destroy()
  play(game, REPLACED_SCENE_STEPS)
  expect(hero).toEqual([])

  game.unloadScene()
  expect(sorted(hero)).toEqual(allOf(['Hero']))
  game.dispose()
})

it('keeps every sheet of a live AnimatedSprite, whichever it shows', async () => {
  const game = await readyGame()
  const extraSheets = [{ texture: '/second.png', cols: 1, rows: 1 }]
  const clips = { first: { frames: [0], fps: 1 }, second: { frames: [8], fps: 1 } }
  const walker = (initialClip: string): SceneJson => scene([animatedEntity('Walker', { extraSheets, clips, initialClip })])
  await enter(game, walker('second'))
  play(game, 1)
  const material = materialOf(game, 'Walker')
  const second = watchDisposals(game, ['Walker'])

  await enter(game, walker('first'))
  play(game, REPLACED_SCENE_STEPS)
  expect(materialOf(game, 'Walker')).not.toBe(material)
  expect(second).toEqual([])

  defined(defined(game.find('Walker')).get(AnimatedSprite)).play('second')
  play(game, 1)
  expect(materialOf(game, 'Walker')).toBe(material)
  game.unloadScene()
  expect(sorted(second)).toEqual(allOf(['Walker']))
  game.dispose()
})

it('waits for Simulation Steps, not frames: a paused game frees nothing', async () => {
  const game = await readyGame()
  await enter(game, level('old'))
  play(game, 2)
  const old = watchDisposals(game, OWN)
  await enter(game, level('new'))

  game.simulate = false
  for (let frame = 0; frame < 2 * REPLACED_SCENE_STEPS; frame += 1) renderFrame(game)
  expect(old).toEqual([])

  game.simulate = true
  play(game, REPLACED_SCENE_STEPS)
  expect(sorted(old)).toEqual(allOf(OWN))
  game.dispose()
})

it('frees nothing before the new scene has drawn, which it cannot until the renderer is ready', async () => {
  fakeRendering.init = 'pending'
  const game = makeGame()
  await enter(game, level('old'))
  const old = watchDisposals(game, OWN)
  await enter(game, level('new'))
  play(game, 2 * REPLACED_SCENE_STEPS)
  expect(old).toEqual([])

  lastFakeRenderer().resolveInit('webgl2')
  await game.ready()
  renderFrame(game)
  expect(sorted(old)).toEqual(allOf(OWN))
  game.dispose()
})

it('frees at once what the new scene itself destroys or stops showing, so nothing piles up while no step runs', async () => {
  const game = await readyGame()
  await enter(game, level('old'))
  play(game, 2)
  const old = watchDisposals(game, OWN)
  await enter(game, level('new'))
  game.simulate = false
  renderFrame(game)
  const gone = watchDisposals(game, ['Ground', 'Dust'])

  defined(defined(game.find('Ground')).get(Tilemap)).texture = '/next.png'
  defined(game.find('Dust')).destroy()

  expect(sorted(gone)).toEqual(allOf(['Ground', 'Dust']))
  expect(old).toEqual([])
  game.dispose()
})

it.each(['unloadScene', 'dispose'] as const)('frees at %s() both the live scene and what waits', async (end) => {
  const game = await readyGame()
  await enter(game, level('old'))
  play(game, 2)
  const old = watchDisposals(game, ALL)
  await enter(game, level('new'))
  play(game, 1)
  const live = watchDisposals(game, OWN)
  expect(old).toEqual([])

  game[end]()

  expect(sorted(old)).toEqual(allOf(ALL))
  expect(sorted(live)).toEqual(allOf(OWN))
  if (end === 'unloadScene') game.dispose()
  expect(old).toHaveLength(2 * ALL.length)
})

it('frees the run mesh of a prepared batch that was drawn at an unloadScene() with no scene after it, and keeps its image', async () => {
  const game = await readyGame()
  await game.assets.prepare(['/shared.png'], { pixelArt: false })
  await enter(game, scene([spriteEntity('Shared', { texture: '/shared.png' })]))
  play(game, 1)
  const shared = watchDisposals(game, ['Shared'])
  const disposeRun = vi.spyOn(onlyRun(game), 'dispose')

  game.unloadScene()

  expect(disposeRun).toHaveBeenCalledTimes(1)
  expect(shared).toEqual([])
  game.dispose()
})

it('never keeps three scenes: the third frees what the first left, once the second was drawn', async () => {
  const game = await readyGame()
  await enter(game, level('first'))
  play(game, 2)
  const first = watchDisposals(game, OWN)
  await enter(game, level('second'))
  play(game, 1)
  const second = watchDisposals(game, OWN)
  expect(first).toEqual([])

  await enter(game, level('third'))
  expect(sorted(first)).toEqual(allOf(OWN))
  expect(second).toEqual([])

  play(game, REPLACED_SCENE_STEPS)
  expect(sorted(second)).toEqual(allOf(OWN))
  game.dispose()
})

it('keeps what the first of three scenes left for the third, if the second was never drawn', async () => {
  const game = await readyGame()
  await enter(game, level('first'))
  play(game, 2)
  const first = watchDisposals(game, OWN)
  await enter(game, level('second'))
  const second = watchDisposals(game, OWN)

  await enter(game, level('third'))
  play(game, REPLACED_SCENE_STEPS - 1)
  expect(first).toEqual([])
  expect(second).toEqual([])
  play(game, 1)

  expect(sorted(first)).toEqual(allOf(OWN))
  expect(sorted(second)).toEqual(allOf(OWN))
  game.dispose()
})

it('frees what waited when the unload of a replaced scene throws, and the rest at the unloadScene() after it', async () => {
  const game = await readyGame()
  const { entities, ...rest } = level('old')
  // Its emitter comes after the entity that throws, so it is still alive once the load failed.
  await enter(game, { ...rest, entities: [...entities.slice(0, 3), { name: 'Faulty', components: [{ type: 'Faulty' }] }, ...entities.slice(3)] })
  play(game, 2)
  const old = watchDisposals(game, ALL)

  expect(() => loadScene(game, level('new'), COMPONENTS)).toThrow('faulty onDestroy')
  // The Tilemap was destroyed by then. The batches of the sprites go with their scene, which has not ended.
  expect(sorted(old)).toEqual(allOf(['Ground']))

  game.unloadScene()
  expect(sorted(old)).toEqual(allOf(ALL))
  game.dispose()
})

it('frees all that a scene left as soon as the one that replaces it fails to load', async () => {
  const game = await readyGame()
  await enter(game, level('old'))
  play(game, 2)
  const old = watchDisposals(game, ALL)

  // A scene file with no entities list fails after the old scene was unloaded.
  expect(() => loadScene(game, { waicaScene: 3 } as SceneJson, COMPONENTS)).toThrow()
  expect(game.entities).toEqual([])
  expect(sorted(old)).toEqual(allOf(ALL))

  game.dispose()
  expect(old).toHaveLength(2 * ALL.length)
})
