import type { PrefabJson } from '@waica/engine'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { spawnerLoopFindings, type SpawnerPrefab } from './spawner-loop-validation.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

// Issue #347: a Spawner whose prefab spawns itself, or a loop of prefabs,
// reaches the author before Play instead of being cut off at run time.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

/** A prefab under `ref` whose Spawner spawns `spawns`; none without it. */
function prefab(ref: string, spawns?: string): SpawnerPrefab {
  const json: PrefabJson = { waicaPrefab: 1, type: 'object', components: spawns === undefined ? [] : [{ type: 'Spawner', props: { prefab: spawns, interval: 4 } }] }
  const [directory, name] = ref.split('/')
  return { prefab: json, relative: `src/${directory}/${name}.${directory === 'characters' ? 'character' : 'object'}.json`, ref }
}

const loops = (prefabs: SpawnerPrefab[]) => spawnerLoopFindings(prefabs).map(({ file, ref }) => ({ file, ref }))

describe('spawnerLoopFindings', () => {
  it('passes spawn chains that end, and Spawners naming no prefab or a missing one', () => {
    expect(
      spawnerLoopFindings([
        prefab('objects/pool', 'characters/blob'),
        prefab('characters/blob'),
        prefab('objects/nest', 'objects/egg'),
        prefab('objects/egg', 'characters/blob'),
        prefab('objects/empty', ''),
        prefab('objects/lost', 'objects/nowhere'),
      ]),
    ).toEqual([])
  })

  it('reports a prefab that spawns itself', () => {
    expect(spawnerLoopFindings([prefab('objects/nest', 'objects/nest')])).toEqual([
      {
        severity: 'warning',
        code: 'spawner-loop',
        message:
          'Spawner of "objects/nest" spawns "objects/nest", its own prefab: its spawns would spawn more without end, so their Spawners spawn nothing. Spawn another prefab, or take the Spawner off "objects/nest".',
        file: 'src/objects/nest.object.json',
        ref: 'objects/nest:Spawner.prefab',
      },
    ])
  })

})

describe('spawnerLoopFindings through several prefabs', () => {
  it('reports a loop once, from its first prefab in ref order', () => {
    const findings = spawnerLoopFindings([prefab('objects/egg', 'characters/hen'), prefab('characters/hen', 'objects/nest'), prefab('objects/nest', 'objects/egg')])
    expect(findings.map(({ file, ref }) => ({ file, ref }))).toEqual([{ file: 'src/characters/hen.character.json', ref: 'characters/hen:Spawner.prefab' }])
    expect(findings[0]?.message).toBe(
      'Spawners loop through prefabs "characters/hen" → "objects/nest" → "objects/egg" → "characters/hen": they would spawn without end, so at run time the loop is cut where it comes round and that spawn spawns nothing. Make one of them spawn a prefab outside the loop, or take its Spawner off.',
    )
  })

  it('reports each loop once, and a chain that runs into a loop only through the loop', () => {
    expect(
      loops([
        prefab('objects/a', 'objects/b'),
        prefab('objects/b', 'objects/a'),
        prefab('objects/c', 'objects/d'),
        prefab('objects/d', 'objects/d'),
        prefab('objects/gate', 'objects/c'),
      ]),
    ).toEqual([
      { file: 'src/objects/a.object.json', ref: 'objects/a:Spawner.prefab' },
      { file: 'src/objects/d.object.json', ref: 'objects/d:Spawner.prefab' },
    ])
  })
})

describe('spawner-loop in validate_project', () => {
  it('reads the prefab files, and leaves a scene entity that spawns into a chain alone', async () => {
    const spawner = (spawns: string) => ({ type: 'Spawner', props: { prefab: spawns, interval: 4 } })
    const project = await makeProject({
      'src/objects/nest.object.json': JSON.stringify({ waicaPrefab: 1, type: 'object', components: [spawner('objects/nest')] }),
      'src/objects/pool.object.json': JSON.stringify({ waicaPrefab: 1, type: 'object', components: [spawner('characters/blob')] }),
      'src/characters/blob.character.json': JSON.stringify({ waicaPrefab: 1, type: 'character', components: [] }),
      'src/scenes/main.scene.json': JSON.stringify({
        waicaScene: 3,
        entities: [
          { name: 'Nest', prefab: 'objects/nest', position: [2, 0] },
          { name: 'Pool', prefab: 'objects/pool', position: [4, 0], overrides: { Spawner: { prefab: 'objects/pool' } } },
          { name: 'Pipe', position: [6, 0], components: [spawner('objects/pool')] },
        ],
      }),
    })
    roots.push(project)
    const { findings } = await validateProject(project)
    expect(findings.filter((finding) => finding.code === 'spawner-loop').map(({ file, ref }) => ({ file, ref }))).toEqual([
      { file: 'src/objects/nest.object.json', ref: 'objects/nest:Spawner.prefab' },
    ])
  })
})
