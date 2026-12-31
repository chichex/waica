// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('../test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import type { LighterVersion } from '../model-versions.js'
import { boxFile, boxMesh, ShapedModels } from '../physics-3d/test-model-collider.js'
import { loadScene, type SceneComponentJson, type SceneEntityJson } from '../scene.js'
import { StateMachine } from '../state/state-machine.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment, type Game3d } from '../test-game-3d.js'
import { beforeRender, copyMeshes, drawnAt, inShadowMap, lookingFrom } from '../test-model-copies.js'
import { drawnMeshes, renderFrame } from '../test-sprite-batches.js'
import { defined } from '../test-support.js'
import { Animator } from './animator.js'
import { Collider } from './collider.js'
import { Model } from './model.js'

// Issue #487, ADR 0082: a Model far from the camera draws a lighter version of itself, and then nothing.

use3dTestEnvironment()

/** One box, named after what it is a version of. */
const named = (name: string) => (): THREE.Object3D[] => [Object.assign(boxMesh([1, 1, 1]), { name })]

/** A box that a bone moves. */
function puppet(): THREE.Object3D[] {
  const body = new THREE.SkinnedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial())
  const bone = new THREE.Bone()
  body.name = 'puppet'
  body.add(bone)
  body.bind(new THREE.Skeleton([bone]))
  return [body]
}

const FILES = { '/assets/full.glb': named('full'), '/assets/mid.glb': named('mid'), '/assets/far.glb': named('far'), '/assets/puppet.glb': puppet }
const MID = { src: 'waica:mid.glb', from: 30 }
const FAR = { src: 'waica:far.glb', from: 60 }
const PUPPET = { src: 'waica:puppet.glb', from: 30 }

interface Stage extends Game3d {
  /** Draws a frame from (0, 0, z), and says which boxes were in it. */
  from: (z: number) => string[]
  model: Model
}

/** A scene with an entity at the origin, `Tree`, that has that Model and what is beside it. `before` runs before anything loads. */
async function stage(props: Record<string, unknown>, { beside = [], entity = {}, others = [], before }: {
  beside?: SceneComponentJson[]
  entity?: Partial<SceneEntityJson>
  others?: SceneEntityJson[]
  before?: (models: ShapedModels) => void
} = {}): Promise<Stage> {
  const models = new ShapedModels(FILES)
  before?.(models)
  const built = await ready3dGame(undefined, undefined, { models })
  const { game } = built
  const tree: SceneEntityJson = { name: 'Tree', ...entity, components: [{ type: 'Model', props }, ...beside] }
  loadScene(game, scene3d([...others, tree]), registryOf({ Model, Animator, StateMachine, Collider }))
  const model = defined(defined(game.find('Tree')).get(Model))
  const from = (z: number): string[] => {
    game.camera.position.set(0, 0, z)
    renderFrame(game)
    return drawnMeshes(game).map(({ name }) => name)
  }
  return { ...built, models, model, from }
}

/** The same, once its files have arrived. */
async function loadedStage(...args: Parameters<typeof stage>): Promise<Stage> {
  const built = await stage(...args)
  await built.game.assets.ready()
  return built
}

const warnings = () => vi.spyOn(console, 'warn').mockImplementation(() => {})

const FULL = { src: 'waica:full.glb' }

describe('a Model with lighter versions (issue #487)', () => {
  it('changes as the camera goes away and comes back, and does not flicker at the limit', async () => {
    const { from, model } = await loadedStage({ ...FULL, lighter: [FAR, MID], drawDistance: 100 })

    expect([5, 29, 30, 29, 28, 61, 100, 96, 94, 5].map(from)).toEqual([['full'], ['full'], ['mid'], ['mid'], ['full'], ['far'], [], [], ['far'], ['full']])
    expect([model.drawnVersion, from(31), model.drawnVersion, from(200), model.drawnVersion]).toEqual([0, ['mid'], 1, [], 'none'])
  })

  it.each([
    ['scaled', { scale: [10, 10, 10] }, []],
    ['a child of a moved and scaled one', { parent: 'Hill', position: [0, 0, 1] }, [{ name: 'Hill', position: [0, 0, -5], scale: [5, 5, 5] }]],
  ] satisfies [string, Partial<SceneEntityJson>, SceneEntityJson[]][])('measures to the entity in world units, also one that is %s', async (_, entity, others) => {
    const { from } = await loadedStage({ ...FULL, lighter: [MID] }, { entity, others })
    expect([29.9, 30].map(from)).toEqual([['full'], ['mid']])
  })

  it('asks for every file with the scene, each resolved as the scene’s own names are', async () => {
    const { models } = await stage({ ...FULL, lighter: [MID, FAR] })
    expect(models.loadCalls).toEqual(['/assets/full.glb', '/assets/mid.glb', '/assets/far.glb'])
  })

  it('casts and receives shadows as it says, in every version, live', async () => {
    const { from, game, model } = await loadedStage({ ...FULL, lighter: [MID], castShadows: false })
    const flags = (): boolean[][] => [5, 40].map((z) => {
      from(z)
      return drawnMeshes(game).flatMap(({ castShadow, receiveShadow }) => [castShadow, receiveShadow])
    })
    expect(flags()).toEqual([[false, true], [false, true]])
    model.castShadows = true
    model.receiveShadows = false
    expect(flags()).toEqual([[true, false], [true, false]])
  })
})

describe('a lighter version that is not there (issue #487)', () => {
  it('leaves the one before it until its file arrives, and for good when it fails', async () => {
    const warn = warnings()
    const { from, game, models } = await stage({ ...FULL, lighter: [MID, FAR] }, { before: (files) => { files.hold('/assets/far.glb'); files.failUrl('/assets/mid.glb') } })
    await vi.waitFor(() => expect(game.assets.status.pending).toBe(1))
    expect([40, 70].map(from)).toEqual([['full'], ['full']])

    models.release('/assets/far.glb')
    await game.assets.ready()

    expect([40, 70].map(from)).toEqual([['full'], ['far']])
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('waits for the Model’s own file, so nothing else is under its root before it', async () => {
    const { from, game, model, models } = await stage({ ...FULL, lighter: [MID] }, { before: (files) => files.hold('/assets/full.glb') })
    await vi.waitFor(() => expect(game.assets.status.pending).toBe(1))
    expect([from(40), model.drawnVersion]).toEqual([[], 'none'])
    expect(defined(model.root).children).toEqual([defined(model.handle).root])

    models.release('/assets/full.glb')
    await game.assets.ready()
    expect(from(40)).toEqual(['mid'])
  })

  it('is skipped with a warning when it has a skeleton: the one before it is drawn', async () => {
    const warn = warnings()
    const { from } = await loadedStage({ ...FULL, lighter: [{ ...MID, from: 10 }, PUPPET] })

    expect([5, 20, 40].map(from)).toEqual([['full'], ['mid'], ['mid']])
    expect(warn.mock.calls).toEqual([['[waica] "Tree": the lighter version "/assets/puppet.glb" of its Model is not drawn: it has a skeleton. The version before it is drawn instead']])
  })
})

describe('a Model whose own file is not drawn (issue #487)', () => {
  const copies = '0 0 0 0 0 0 1 1 1;0 0 -40 0 0 0 1 1 1'
  const gone = { src: 'waica:gone.glb' }

  it.each([
    ['a file that failed', gone, 'none'],
    ['the copies of a file that failed', { ...gone, copies }, { versions: [0, 0], none: 2 }],
    ['the copies of a file with a skeleton', { src: 'waica:puppet.glb', copies }, { versions: [0, 0], none: 2 }],
  ])('says that no version draws it: %s', async (_, own, drawnVersion) => {
    warnings()
    const { from, model } = await loadedStage({ ...own, lighter: [MID] }, { before: (files) => files.failUrl('/assets/gone.glb') })
    expect(from(5)).toEqual([])
    expect(model.drawnVersion).toEqual(drawnVersion)
  })
})

describe('the copies of a Model with lighter versions (issue #487)', () => {
  const copies = [{ position: [0, 0, 0] }, { position: [0, 0, -40] }, { position: [0, 0, -80] }]

  /** How many copies each mesh draws, for the camera and for a map that sees them all. */
  function drawn(model: Model): { seen: number[]; casting: number[] } {
    const all = lookingFrom([0, 0, 500], [0, 0, 0], new THREE.OrthographicCamera(-500, 500, 500, -500, 0.1, 1000))
    const { seen, casting } = copyMeshes(model.root)
    for (const mesh of seen) beforeRender(mesh, all)
    return { seen: seen.map(({ count }) => count), casting: casting.map((mesh) => inShadowMap(mesh, all, () => drawnAt(mesh).length)) }
  }

  it('are drawn each in the version of its own distance, and cast the shadow of that one', async () => {
    const { from, model } = await loadedStage({ ...FULL, lighter: [MID], drawDistance: 75, copies })
    from(5)
    expect(model.drawnVersion).toEqual({ versions: [1, 1], none: 1 })
    expect(drawn(model)).toEqual({ seen: [1, 1], casting: [1, 1] })
    expect(model.copyCount).toEqual({ total: 3, drawn: 2 })

    from(-100)
    expect(model.drawnVersion).toEqual({ versions: [1, 1], none: 1 })
    from(1000)
    expect([model.drawnVersion, drawn(model)]).toEqual([{ versions: [0, 0], none: 3 }, { seen: [0, 0], casting: [0, 0] }])
  })

  it('never go away for a lighter version with a skeleton, nor their shadow', async () => {
    const warn = warnings()
    const { from, model } = await loadedStage({ ...FULL, lighter: [PUPPET], copies })
    from(5)

    expect(model.drawnVersion).toEqual({ versions: [3, 0], none: 0 })
    expect(drawn(model)).toEqual({ seen: [3], casting: [3] })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('take their lighter versions beside an Animator too: it moves none of them', async () => {
    warnings()
    const { from, model } = await loadedStage({ ...FULL, lighter: [MID], copies }, { beside: [{ type: 'Animator' }] })
    from(5)
    expect(model.drawnVersion).toEqual({ versions: [1, 2], none: 0 })
  })
})

describe('a Model that moves (issue #487)', () => {
  it.each([
    ['its file has a skeleton', { own: { src: 'waica:puppet.glb' }, beside: [], drawn: 'puppet', why: '"/assets/puppet.glb" has a skeleton' }],
    ['an Animator is beside it', { own: FULL, beside: [{ type: 'Animator' }], drawn: 'full', why: 'the Animator beside it moves only its own file' }],
  ])('is drawn whole at any distance, with one warning, when %s', async (_, { own, beside, drawn, why }) => {
    const warn = warnings()
    const { from, model } = await loadedStage({ ...own, lighter: [MID] }, { beside })

    expect([5, 40, 80].map(from)).toEqual([[drawn], [drawn], [drawn]])
    expect(model.drawnVersion).toBe(0)
    expect(warn.mock.calls).toEqual([[`[waica] "Tree": its Model draws no lighter version: ${why}`]])
  })

  it.each([['with a skeleton', { src: 'waica:puppet.glb' }, 'puppet'], ['beside an Animator', FULL, 'full']])('still stops being drawn at its draw distance, with no warning: %s', async (_, own, name) => {
    const warn = warnings()
    const { from } = await loadedStage({ ...own, drawDistance: 50 }, { beside: [{ type: 'Animator' }] })
    expect([5, 50, 5].map(from)).toEqual([[name], [], [name]])
    expect(warn).not.toHaveBeenCalled()
  })

  it('takes its versions with a clip in its file that nobody plays', async () => {
    const { from, model } = await loadedStage({ ...FULL, lighter: [MID] })
    expect(defined(model.handle).animations).toHaveLength(1)
    expect(from(40)).toEqual(['mid'])
  })
})

describe('what stays the Model’s own file, whatever is drawn (issue #487)', () => {
  it('is its handle and the shape of its Collider', async () => {
    const lighter = [{ src: boxFile([6, 6, 6]), from: 30 }]
    const { from, game, model } = await loadedStage({ src: boxFile([2, 2, 2]), lighter }, { beside: [{ type: 'Collider', props: { shape: 'mesh' } }] })
    const { handle } = model
    from(40)

    expect(model.drawnVersion).toBe(1)
    expect(model.handle).toBe(handle)
    expect(game.query.ray({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 20)?.point.y).toBeCloseTo(1, 4)
  })
})

describe('a Model with no lighter version and no draw distance (issue #487)', () => {
  it('has what it had before, however far the camera goes', async () => {
    const { from, model } = await loadedStage(FULL)
    expect([5, 1e6].map(from)).toEqual([['full'], ['full']])
    expect(defined(model.root).children).toEqual([defined(model.handle).root])
    expect([model.lighter, model.drawDistance, model.drawnVersion]).toEqual([[], 0, null])
  })
})

describe('Model.lighter and Model.drawDistance, set from code (issue #487)', () => {
  it('change what is drawn in the frame after the files arrive', async () => {
    const { from, game, model } = await loadedStage(FULL)
    model.lighter = [FAR, { ...MID, src: '/assets/mid.glb' }]
    await game.assets.ready()
    expect(from(40)).toEqual(['mid'])
    // As it reads them: the nearest first.
    expect(model.lighter.map(({ from: start }) => start)).toEqual([30, 60])

    model.lighter = []
    await game.assets.ready()
    expect([from(40), model.drawnVersion]).toEqual([['full'], null])
  })

  it('stop drawing it, and draw it again, with nothing built again', async () => {
    const { from, model } = await loadedStage(FULL)
    const { handle } = model
    model.drawDistance = 20
    expect([from(40), model.drawnVersion]).toEqual([[], 'none'])
    model.drawDistance = 0
    expect([from(40), model.drawnVersion]).toEqual([['full'], null])
    expect(model.handle).toBe(handle)
  })

  it('warn once of the same mistake, and then draw it whole at any distance', async () => {
    const warn = warnings()
    const { from, model } = await loadedStage({ ...FULL, lighter: [MID], drawDistance: 50 })
    for (let step = 0; step < 3; step += 1) {
      model.lighter = [{ src: '/assets/mid.glb', from: -1 }]
      model.drawDistance = -5
    }
    await defined(model.handle).settled

    expect(from(400)).toEqual(['full'])
    expect(warn.mock.calls).toEqual([
      ['[waica] "Tree": its Model draws no lighter version: version 1 of 1 has -1 where a distance of 0 or more goes'],
      ['[waica] "Tree": its Model has no draw distance: it must be a distance of 0 or more; got -5'],
    ])
    expect([model.lighter, model.drawDistance]).toEqual([[], 0])
    model.lighter = 'far.glb' as unknown as LighterVersion[]
    expect(warn).toHaveBeenLastCalledWith('[waica] "Tree": its Model draws no lighter version: it must be a list of versions; got "far.glb"')
  })
})

describe('a basic shape (issue #487)', () => {
  it('stops being drawn at its draw distance, alone and as copies, and has no lighter version', async () => {
    const { from, game, model, models } = await stage({ shape: 'box', lighter: [MID], drawDistance: 40 })
    const count = (z: number): number => from(z).length

    expect([5, 35, 40, 39, 5].map(count)).toEqual([1, 1, 0, 0, 1])
    expect(models.loadCalls).toEqual([])

    model.copies = [{ position: [0, 0, 0] }, { position: [0, 0, 30] }]
    from(50)
    expect(model.drawnVersion).toEqual({ versions: [1], none: 1 })
    model.drawDistance = 0
    renderFrame(game)
    expect(model.drawnVersion).toBeNull()
  })
})

describe('a Model with lighter versions, while the game changes it (issue #487)', () => {
  it('stays hidden when the game hides it', async () => {
    const { from, model } = await loadedStage({ ...FULL, lighter: [MID] })
    from(5)
    defined(model.handle).root.visible = false
    expect(from(6)).toEqual([])
  })

  it('takes a new distance, or the same list again, with nothing built again', async () => {
    const { from, model } = await loadedStage({ ...FULL, lighter: [MID] })
    const { handle } = model
    model.lighter = [{ src: '/assets/mid.glb', from: 50 }]
    expect([40, 60].map(from)).toEqual([['full'], ['mid']])
    model.lighter = [...model.lighter]
    expect([from(60), model.handle === handle]).toEqual([['mid'], true])
  })
})
