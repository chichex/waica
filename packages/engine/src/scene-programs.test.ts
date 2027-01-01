// How long the shader programs of a 3D scene live (issue #488, ADR 0080), by three's own count of who uses each one.
import * as THREE from 'three/webgpu'
import { expect, it } from 'vitest'
import { ScenePrograms } from './scene-programs.js'
import { REPLACED_SCENE_STEPS, SpriteBatches } from './sprite-batches.js'
import { CountedPrograms } from './test-pipelines.js'

/** A Game reduced to what keeps programs: the objects of its live scene, and the Sprite Batches, which say when a scene replaced another. */
class Stage {
  readonly gpu = new CountedPrograms()
  private readonly programs = new ScenePrograms(() => ({ _pipelines: this.gpu.pipelines }))
  private readonly batches = new SpriteBatches({ texture: () => { throw new Error('no scene here has an image') } }, this.programs)
  /** What destroys each object of the live scene; null with none. */
  private objects: (() => void)[] | null = null

  /** Loads a scene with an object drawn with each of these programs, over the live one if there is any. */
  enter(...names: string[]): void {
    if (this.objects) {
      this.batches.beginReplacement()
      this.unload()
      this.batches.endUnloading()
    }
    this.objects = []
    for (const name of names) this.show(name)
  }

  /** One more object in the live scene; what it returns destroys it. */
  show(name: string): () => void {
    const destroy = this.gpu.draw(name)
    this.objects?.push(destroy)
    return destroy
  }

  /** The same, for an object whose material the scene gives to retire() when it ends, as an emitter's. */
  showRetired(name: string): void {
    const material = new THREE.Material()
    material.addEventListener('dispose', this.gpu.draw(name))
    this.objects?.push(() => this.batches.retire(material))
  }

  unload(): void {
    for (const destroy of this.objects ?? []) destroy()
    this.objects = null
    this.batches.unload()
  }

  /** Runs and draws `steps` frames of one Simulation Step. */
  play(steps: number): void {
    for (let step = 0; step < steps; step += 1) {
      this.batches.stepped()
      this.programs.frameDrawn()
      this.batches.frameDrawn()
    }
  }
}

it('keeps the program of what the first scene destroyed for when it loads again, however late that shows', () => {
  const stage = new Stage()
  stage.enter('ground')
  const kill = stage.show('skeleton')
  stage.play(2)
  kill()
  stage.play(2)

  stage.enter('ground')
  stage.play(2 * REPLACED_SCENE_STEPS)
  stage.show('skeleton')

  expect(stage.gpu.compiled).toEqual(['ground', 'skeleton'])
})

it('retains scene programs compiled during selection but frees overlay programs with their last user', () => {
  const gpu = new CountedPrograms()
  const programs = new ScenePrograms(() => ({ _pipelines: gpu.pipelines }))
  const overlay = { dispose: () => {} }
  programs.frameDrawn(() => { overlay.dispose = gpu.draw('outline') })
  // A new material compiles while the same outline is still being drawn.
  const removeModel = gpu.draw('model')
  programs.frameDrawn(() => {})
  overlay.dispose()
  removeModel()
  expect(gpu.freed).toEqual(['outline'])
  const restoreModel = gpu.draw('model')
  expect(gpu.compiled).toEqual(['outline', 'model'])
  restoreModel()
  programs.releaseAll()
})

it('adds a single use to a program, however many objects come and go with it', () => {
  const stage = new Stage()
  stage.enter()
  for (let shot = 0; shot < 1000; shot += 1) {
    const destroy = stage.show('shot')
    stage.play(1)
    destroy()
  }

  expect(stage.gpu.compiled).toEqual(['shot'])
  expect(stage.gpu.uses).toEqual([1])
})

it('frees what only the old scene used at the replacement after its own, once the new scene has run 60 steps', () => {
  const stage = new Stage()
  stage.enter('shared', 'old')
  stage.play(2)
  stage.enter('shared', 'new')
  stage.play(2 * REPLACED_SCENE_STEPS)
  expect(stage.gpu.freed).toEqual([])

  stage.enter('shared', 'new')
  stage.play(REPLACED_SCENE_STEPS - 1)
  expect(stage.gpu.freed).toEqual([])
  stage.play(1)

  expect(stage.gpu.freed).toEqual(['old'])
  expect(stage.gpu.compiled).toEqual(['shared', 'old', 'new'])
  expect([...stage.gpu.shaders]).toEqual(['shared vertex', 'shared', 'new vertex', 'new'])
})

it('compiles nothing for what both scenes have and the new one had off camera for its first 60 steps', () => {
  const stage = new Stage()
  stage.enter('ground', 'tree')
  stage.play(2)
  stage.enter('ground')
  stage.play(2 * REPLACED_SCENE_STEPS)

  stage.show('tree')

  expect(stage.gpu.compiled).toEqual(['ground', 'tree'])
})

it.each([
  { how: 'played to the end', steps: REPLACED_SCENE_STEPS, alive: 3 },
  { how: 'cut short', steps: 10, alive: 4 },
])('keeps no more programs after many restarts with another number of copies each, $how', ({ steps, alive }) => {
  const stage = new Stage()
  for (let restart = 0; restart < 20; restart += 1) {
    stage.enter('ground', `${restart} copies`)
    stage.play(steps)
  }

  // The ground's, the live copies' and those of the last scenes.
  expect(stage.gpu.uses).toHaveLength(alive)
})

it('frees nothing the live scene used when another two replace it in a row, the second before 60 steps', () => {
  const stage = new Stage()
  stage.enter('ground', 'old')
  stage.play(2)
  stage.enter('ground', 'door')
  stage.play(10)
  stage.enter('ground')
  stage.play(2 * REPLACED_SCENE_STEPS)

  stage.show('door')

  expect(stage.gpu.compiled).toEqual(['ground', 'old', 'door'])
  expect(stage.gpu.freed).toEqual(['old'])
})

it('frees the program of a material that waited for the next scene too, one replacement later', () => {
  const stage = new Stage()
  stage.enter('ground')
  stage.showRetired('dust')
  stage.play(2)
  stage.enter('ground')
  stage.play(REPLACED_SCENE_STEPS)
  expect(stage.gpu.uses).toEqual([2, 1])

  stage.enter('ground')
  stage.play(REPLACED_SCENE_STEPS)

  expect(stage.gpu.freed).toEqual(['dust'])
})

it('frees every program at once when the scene ends with no other after it', () => {
  const stage = new Stage()
  stage.enter('first')
  stage.play(2)
  stage.enter('second')
  const destroy = stage.show('gone')
  stage.play(2)
  destroy()

  stage.unload()

  expect(stage.gpu.uses).toEqual([])
  expect(stage.gpu.shaders.size).toBe(0)
})

it('holds nothing of a renderer that keeps its programs in another way, nor a compute program', () => {
  const compute = { usedTimes: 1, computeProgram: { usedTimes: 1 } }
  const caches = new Map([['compute', compute]])
  const renderers = [{}, { _pipelines: null }, { _pipelines: { caches } }, { _pipelines: { caches, get: () => ({}), delete: () => null } }]
  for (const renderer of renderers) {
    const programs = new ScenePrograms(() => renderer)
    programs.frameDrawn()
    programs.sweep()
    programs.releaseAll()
  }
  expect(compute).toEqual({ usedTimes: 1, computeProgram: { usedTimes: 1 } })
})
