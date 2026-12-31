import { readFile } from 'node:fs/promises'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ValidationFinding } from './validation.js'

// Issue #487: the lighter versions of a Model and its draw distance, checked by the engine's own rule.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const SCENE = 'src/scenes/main.scene.json'
const TREE = 'src/art/tree.gltf'
const RIG = 'src/art/rig.glb'
/** A clip of the file, which nothing plays unless an Animator is beside the Model. */
const LOOSE_CLIP = { name: 'Sway', channels: [], samplers: [] }

const model = (props: Record<string, unknown>) => ({ type: 'Model', props })
const entity = (name: string, props: Record<string, unknown>, ...beside: unknown[]) => ({ name, components: [model(props), ...beside] })
const prefab = (components: unknown[], children: unknown[] = []): string => JSON.stringify({ waicaPrefab: 1, type: 'object', components, children })

const far = (src: string, from = 30) => [{ src, from }]
const LIGHT = far('src/art/far.gltf')

/** Everything said of models in a 3D scene with these entities, in a project with a tree, a lighter one, a file with a skeleton, a prefab of the tree and these files. */
async function findingsOf(entities: unknown[], files: Record<string, string> = {}): Promise<ValidationFinding[]> {
  const project = await makeProject({
    ...files,
    [RIG]: new Uint8Array(await readFile(new URL('../../engine/fixtures/rig.glb', import.meta.url))),
    [TREE]: JSON.stringify({ asset: { version: '2.0' }, animations: [LOOSE_CLIP] }),
    'src/art/far.gltf': JSON.stringify({ asset: { version: '2.0' } }),
    'src/art/needy.gltf': JSON.stringify({ asset: { version: '2.0' }, extensionsRequired: ['VENDOR_shape'] }),
    'src/objects/tree.object.json': prefab([model({ src: TREE, lighter: LIGHT })]),
    [SCENE]: JSON.stringify({ waicaScene: 3, render: { space: '3d' }, camera: { kind: 'perspective' }, entities }),
  })
  roots.push(project)
  return (await validateProject(project)).findings.filter(({ code }) => code.includes('model'))
}

const invalid = (ref: string, message: string) => ({ severity: 'error', code: 'invalid-model-versions', message: `Model "${ref}" ${message}.`, file: SCENE, ref })
const animated = (ref: string, message: string, file = SCENE) => ({ severity: 'warning', code: 'animated-model-versions', message: `Model "${ref}" ${message}`, file, ref })
const whole = (ref: string, why: string, file = SCENE) => animated(ref, `does not use its lighter versions: ${why}, so its own file is drawn at any distance, up to its drawDistance.`, file)
const SKELETON = `"${RIG}" has a skeleton, and only that file is animated`

describe('validate_project on the lighter versions of a Model (issue #487)', () => {
  it('finds nothing in the ones the engine draws, nor in a Model that declares none', async () => {
    expect(await findingsOf([
      entity('Tree', { src: TREE, lighter: [...LIGHT, { src: '', from: 5 }], drawDistance: 90 }),
      entity('Wood', { src: TREE, lighter: LIGHT, copies: '0 0 0 0 0 0 1 1 1' }, { type: 'Animator', props: {} }),
      entity('Crate', { shape: 'box', drawDistance: 40 }), entity('Plain', { src: TREE }), entity('Hero', { src: RIG, drawDistance: 60 }, { type: 'Animator', props: {} }),
      { name: 'Grove', prefab: 'objects/tree', overrides: { Model: { lighter: far('src/art/far.gltf', 12) } } },
    ])).toEqual([])
  })

  it('reports what it cannot read, in a scene and in the override of an instance', async () => {
    expect(await findingsOf([
      entity('Text', { src: TREE, lighter: 'far.glb' }), entity('Back', { src: TREE, lighter: [...LIGHT, { src: TREE, from: -1 }] }),
      entity('Typo', { src: TREE, lighter: [{ source: 'src/art/far.gltf', from: 30 }] }), entity('Pair', { src: TREE, lighter: [['src/art/far.gltf', 30]] }),
      entity('Never', { src: TREE, drawDistance: -5 }), entity('Word', { src: TREE, drawDistance: '40' }),
      { name: 'Null', prefab: 'objects/tree', overrides: { Model: { lighter: null, drawDistance: null } } },
    ])).toEqual([
      invalid('Text', 'draws no lighter version: it must be a list of versions; got "far.glb"'),
      invalid('Back', 'draws no lighter version: version 2 of 2 has -1 where a distance of 0 or more goes'),
      invalid('Typo', 'draws no lighter version: version 1 of 1 has a field "source", which is neither src nor from'),
      invalid('Pair', 'draws no lighter version: version 1 of 1 is a list and not a { src, from }'),
      invalid('Never', 'has no draw distance: it must be a distance of 0 or more; got -5'),
      invalid('Word', 'has no draw distance: it must be a distance of 0 or more; got "40"'),
      invalid('Null', 'draws no lighter version: it must be a list of versions; got null'),
      invalid('Null', 'has no draw distance: it must be a distance of 0 or more; got null'),
    ])
  })

  it('warns that a basic shape has none', async () => {
    expect(await findingsOf([entity('Crate', { shape: 'box', lighter: LIGHT })])).toEqual([
      { severity: 'warning', code: 'model-versions-ignored', message: 'Model "Crate" has lighter versions and no src: a basic shape has none, so they are ignored.', file: SCENE, ref: 'Crate' },
    ])
  })
})

describe('validate_project on the file of a lighter version (issue #487)', () => {
  it('reports one that is not there and one that never loads, also when an instance names it', async () => {
    const findings = await findingsOf([
      entity('Tree', { src: TREE, lighter: far('src/art/gone.glb') }),
      { name: 'Grove', prefab: 'objects/tree', overrides: { Model: { lighter: [...LIGHT, ...far('src/art/lost.glb')] } } },
      { name: 'Needy', prefab: 'objects/tree', overrides: { Model: { lighter: far('src/art/needy.gltf') } } },
    ])

    expect(findings.map(({ code, ref, message }) => [code, ref, message.slice(0, 72)])).toEqual([
      ['missing-model', 'Model.lighter', 'Component "Model" param "lighter" references missing model "src/art/gone'],
      ['missing-model', 'Model.lighter', 'Component "Model" param "lighter" references missing model "src/art/lost'],
      ['unsupported-model-extension', 'Model.lighter', 'Component "Model" param "lighter" references "src/art/needy.gltf", which'],
    ])
  })
})

describe('validate_project on lighter versions of a Model that moves (issue #487)', () => {
  it('warns of a skeleton in its file, of an Animator beside it and of a version with a skeleton', async () => {
    expect(await findingsOf([
      entity('Hero', { src: RIG, lighter: LIGHT }), entity('Mill', { src: TREE, lighter: LIGHT }, { type: 'Animator', props: {} }),
      entity('Statue', { src: TREE, lighter: [...LIGHT, ...far(RIG, 60)] }), entity('Statues', { src: TREE, lighter: far(RIG), copies: '0 0 0 0 0 0 1 1 1' }),
    ])).toEqual([
      whole('Hero', SKELETON), whole('Mill', `the Animator beside it moves only "${TREE}"`),
      ...['Statue', 'Statues'].map((ref) => animated(ref, `does not draw its lighter version "${RIG}", which has a skeleton: the version before it is drawn instead.`)),
    ])
  })

  it('warns when the prefab has one half and its instance the other, a child included', async () => {
    expect(await findingsOf([
      { name: 'Swapped', prefab: 'objects/tree', overrides: { Model: { src: RIG } } },
      { name: 'Turning', prefab: 'objects/tree', components: [{ type: 'Animator', props: {} }] },
      { name: 'Stand', prefab: 'objects/stand', childOverrides: { Rider: { Model: { lighter: LIGHT } } } },
      { name: 'Same', prefab: 'objects/tree', overrides: { Model: { castShadows: false } } },
    ], { 'src/objects/stand.object.json': prefab([model({ shape: 'box' })], [entity('Rider', { src: RIG })]) })).toEqual([
      whole('Swapped', SKELETON), whole('Turning', `the Animator beside it moves only "${TREE}"`), whole('Stand › Rider', SKELETON),
    ])
  })

  it('warns once at a prefab that has both, and not at each instance', async () => {
    const file = 'src/objects/hero.object.json'
    const findings = await findingsOf(
      [{ name: 'First', prefab: 'objects/hero' }, { name: 'Second', prefab: 'objects/hero' }],
      { [file]: prefab([model({ src: RIG, lighter: LIGHT })], [entity('Squire', { src: RIG, lighter: LIGHT })]) },
    )
    expect(findings).toEqual([whole('objects/hero', SKELETON, file), whole('Squire', SKELETON, file)])
  })
})
