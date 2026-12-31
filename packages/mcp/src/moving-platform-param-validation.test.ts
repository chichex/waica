import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { movingPlatformParamFindings } from './moving-platform-param-validation.js'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

// Issue #315: a MovingPlatform's path is a list of [x, y] points, its numbers
// keep the bounds its inspector declares and loop is a boolean.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const FILE = 'src/scenes/main.scene.json'
const site = { file: FILE, ref: 'Lift', space: '2d' } as const
const refs = (props: unknown): Array<string | undefined> =>
  movingPlatformParamFindings(props, site).map((finding) => finding.ref)

describe('MovingPlatform params', () => {
  it('accepts the defaults, absent params and authored values in bounds', () => {
    expect(movingPlatformParamFindings(undefined, site)).toEqual([])
    expect(movingPlatformParamFindings({}, site)).toEqual([])
    expect(refs({ path: [[0, 4], [-2, 4.5]], speed: 1.5, pause: 1, loop: true })).toEqual([])
  })

  it('reports invalid-moving-platform-param for a path that is not a list of [x, y] points', () => {
    for (const path of [[], [[1]], [[1, 2, 3]], [[0, Number.NaN]], [1, 2], 'up', null, [[0, '4']]]) {
      expect(refs({ path }), JSON.stringify(path)).toEqual(['Lift:MovingPlatform.path'])
    }
    const [finding] = movingPlatformParamFindings({ path: [] }, site)
    expect(finding).toMatchObject({ severity: 'error', code: 'invalid-moving-platform-param', file: FILE })
    expect(finding?.message).toContain('a list of at least one [x, y] point')
  })

  it('checks XYZ arity and finite coordinates in 3D', () => {
    const site3d = { ...site, space: '3d' } as const
    expect(movingPlatformParamFindings({ path: [[0, 4, 0]] }, site3d)).toEqual([])
    for (const path of [[], [[1, 2]], [[0, Infinity, 0]], [[0, 0, '0']], [[1, 2, 3, 4]]]) {
      expect(movingPlatformParamFindings({ path }, site3d).map(({ ref }) => ref)).toEqual(['Lift:MovingPlatform.path'])
    }
  })

  it('reports a speed or pause outside its bounds, and a loop that is not true or false', () => {
    expect(refs({ speed: 0, pause: -1, loop: 'false' })).toEqual([
      'Lift:MovingPlatform.speed',
      'Lift:MovingPlatform.pause',
      'Lift:MovingPlatform.loop',
    ])
    expect(movingPlatformParamFindings({ loop: 'false' }, site)[0]?.message).toContain(
      'loop must be true or false; got "false".',
    )
  })
})

describe('MovingPlatform params in validate_project', () => {
  it('reaches validate_project from a scene entity, a prefab and an override', async () => {
    const project = await makeProject({
      'src/scenes/main.scene.json': JSON.stringify({
        waicaScene: 3,
        entities: [
          { name: 'Shuttle', components: [{ type: 'Solid' }, { type: 'MovingPlatform', props: { path: [] } }] },
          { name: 'Lift', prefab: 'tiles/elevator', overrides: { MovingPlatform: { speed: 'fast' } } },
        ],
      }),
      'src/tiles/elevator.tile.json': JSON.stringify({
        waicaPrefab: 1,
        type: 'tile',
        components: [{ type: 'Solid' }, { type: 'MovingPlatform', props: { loop: 1 } }],
      }),
    })
    roots.push(project)
    const { findings } = await validateProject(project)
    expect(findings.filter((finding) => finding.code === 'invalid-moving-platform-param').map((finding) => finding.ref)).toEqual([
      'tiles/elevator:MovingPlatform.loop',
      'Shuttle:MovingPlatform.path',
      'Lift:MovingPlatform.speed',
    ])
  })
})

it('checks instance and child arity in the scene, without repeating a malformed definition', async () => {
  const moving = (path: unknown) => ({ type: 'MovingPlatform', props: { path } })
  const components = (path: unknown) => [{ type: 'Collider' }, moving(path)]
  const prefab = 'tiles/elevator'
  const project = await makeProject({
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'third-person' }),
    'src/tiles/elevator.tile.json': JSON.stringify({ waicaPrefab: 1, type: 'tile', components: components([[0, 4]]), children: [
      { name: 'Broken', components: components([]) }, { name: 'Deck', components: components([[0, 4, 0]]) },
    ] }),
    'src/scenes/main.scene.json': JSON.stringify({ waicaScene: 3, render: { space: '3d' }, entities: [
      { name: 'Inherited', prefab },
      { name: 'Repaired', prefab, overrides: { MovingPlatform: { path: [[0, 4, 0]] } } },
      { name: 'Override', prefab, overrides: { MovingPlatform: { path: [[0, 4, 0]], pause: -1 } }, childOverrides: {
        Deck: { MovingPlatform: { path: [[0, 4]] } },
        Broken: { MovingPlatform: { path: [[0, 4, 0]] } },
      } },
      { name: 'Inline', components: components([]) },
      { name: 'Mesh', prefab, overrides: { Collider: { shape: 'mesh' }, MovingPlatform: { path: [[0, 4, 0]] } } },
    ] }),
    'src/scenes/flat.scene.json': JSON.stringify({ waicaScene: 3, entities: [{ name: 'Flat', prefab }] }),
  })
  roots.push(project)
  const { findings } = await validateProject(project)
  expect(findings.filter((finding) => finding.code === 'invalid-moving-platform-param').map((finding) => finding.ref).sort()).toEqual([
    'Broken:MovingPlatform.path', 'Flat › Deck:MovingPlatform.path', 'Inherited:MovingPlatform.path',
    'Inline:MovingPlatform.path', 'Override › Deck:MovingPlatform.path', 'Override:MovingPlatform.pause',
  ])
  expect(findings.some(({ ref, message }) => ref === 'Mesh:Collider.shape' && message.includes('beside a MovingPlatform'))).toBe(true)
})
