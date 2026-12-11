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
const refs = (props: unknown): Array<string | undefined> =>
  movingPlatformParamFindings(props, FILE, 'Lift').map((finding) => finding.ref)

describe('MovingPlatform params', () => {
  it('accepts the defaults, absent params and authored values in bounds', () => {
    expect(movingPlatformParamFindings(undefined, FILE, 'Lift')).toEqual([])
    expect(movingPlatformParamFindings({}, FILE, 'Lift')).toEqual([])
    expect(refs({ path: [[0, 4], [-2, 4.5]], speed: 1.5, pause: 1, loop: true })).toEqual([])
  })

  it('reports invalid-moving-platform-param for a path that is not a list of [x, y] points', () => {
    for (const path of [[], [[1]], [[1, 2, 3]], [[0, Number.NaN]], [1, 2], 'up', null, [[0, '4']]]) {
      expect(refs({ path }), JSON.stringify(path)).toEqual(['Lift:MovingPlatform.path'])
    }
    const [finding] = movingPlatformParamFindings({ path: [] }, FILE, 'Lift')
    expect(finding).toMatchObject({ severity: 'error', code: 'invalid-moving-platform-param', file: FILE })
    expect(finding?.message).toContain('a list of at least one [x, y] point')
  })

  it('reports a speed or pause outside its bounds, and a loop that is not true or false', () => {
    expect(refs({ speed: 0, pause: -1, loop: 'false' })).toEqual([
      'Lift:MovingPlatform.speed',
      'Lift:MovingPlatform.pause',
      'Lift:MovingPlatform.loop',
    ])
    expect(movingPlatformParamFindings({ loop: 'false' }, FILE, 'Lift')[0]?.message).toContain(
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
