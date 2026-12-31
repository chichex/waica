import { afterEach, beforeAll, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ValidationFinding } from './validation.js'

// Issue #490: the wind of a Model, checked by the engine's own rule.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const SCENE = 'src/scenes/main.scene.json'
const PREFAB = 'src/objects/tree.object.json'

const model = (props: Record<string, unknown>) => ({ type: 'Model', props })
const entity = (name: string, props: Record<string, unknown>) => ({ name, components: [model({ shape: 'box', ...props })] })

/** What is said of the wind in a 3D scene with these entities, in a project with a prefab of that wind. */
async function findingsOf(entities: unknown[], prefabWind: Record<string, unknown> = { wind: 0.2 }): Promise<ValidationFinding[]> {
  const project = await makeProject({
    [PREFAB]: JSON.stringify({ waicaPrefab: 1, type: 'object', components: [model({ shape: 'box', ...prefabWind })] }),
    [SCENE]: JSON.stringify({ waicaScene: 3, render: { space: '3d' }, camera: { kind: 'perspective' }, entities }),
  })
  roots.push(project)
  return (await validateProject(project)).findings.filter(({ code }) => code.includes('model'))
}

const invalid = (ref: string, problem: string, file = SCENE) => ({ severity: 'error', code: 'invalid-model-wind', message: `Model "${ref}" does not move as it says: ${problem}.`, file, ref })

it('finds nothing in a wind that the engine reads, nor in a Model with none (issue #490)', async () => {
  expect(await findingsOf([
    entity('Tree', { wind: 0.3, windSpeed: 0, windMaterials: ['leaves'] }), entity('Still', { wind: 0, windMaterials: [] }), entity('Plain', {}),
    { name: 'Grove', prefab: 'objects/tree', overrides: { Model: { wind: 1, windMaterials: ['needles'] } } },
  ])).toEqual([])
})

it('reports each field that it cannot read, in a scene, in a prefab and in what an instance overrides (issue #490)', async () => {
  expect(await findingsOf([
    entity('Back', { wind: -1 }), entity('Word', { wind: '0.3', windSpeed: 'fast' }), entity('Name', { windMaterials: 'leaves' }),
    entity('Mixed', { windMaterials: ['leaves', 3] }), { name: 'Null', prefab: 'objects/tree', overrides: { Model: { windSpeed: null } } },
  ], { wind: -2 })).toEqual([
    invalid('objects/tree', 'wind must be a number of 0 or more; got -2', PREFAB),
    invalid('Back', 'wind must be a number of 0 or more; got -1'),
    invalid('Word', 'wind must be a number of 0 or more; got "0.3"'),
    invalid('Word', 'windSpeed must be a number of 0 or more; got "fast"'),
    invalid('Name', 'windMaterials must be a list of names; got "leaves"'),
    invalid('Mixed', 'windMaterials must have only names; entry 2 is 3'),
    invalid('Null', 'windSpeed must be a number of 0 or more; got null'),
  ])
})
