import { afterEach, beforeAll, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)
const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

it.each([true, false])('warns about inactive navigation limits on effective root and child props (3D: %s)', async (is3d) => {
  const body = [{ type: 'Collider' }, { type: 'RigidBody', props: { type: 'kinematic' } }]
  const prefab = {
    waicaPrefab: 1, type: 'object',
    components: [...body, { type: 'Chaser', props: { multiFloor: false } }],
    children: [{ name: 'Rat', components: [...body, { type: 'Patrol', props: { jumpDistance: 2 } }] }],
  }
  const entities = [
    { name: 'Inactive', prefab: 'objects/movers', overrides: { Chaser: { dropHeight: 1 } }, childOverrides: { Rat: { Patrol: { jumpHeight: 0.8 } } } },
    { name: 'Active', prefab: 'objects/movers', overrides: { Chaser: { dropHeight: 'bad', multiFloor: true } }, childOverrides: { Rat: { Patrol: { multiFloor: true } } } },
  ]
  const view = is3d ? { render: { space: '3d' }, camera: { kind: 'perspective' } } : {}
  const project = await makeProject({
    'src/objects/movers.object.json': JSON.stringify(prefab),
    'src/scenes/main.scene.json': JSON.stringify({ waicaScene: 3, ...view, entities }),
  })
  roots.push(project)
  const { findings } = await validateProject(project)
  const notices = findings.filter(({ code }) => code === 'navigation-limits-without-multi-floor')
  expect(notices.map(({ severity, ref }) => [severity, ref])).toEqual(is3d ? [['warning', 'Inactive › Rat:Patrol'], ['warning', 'Inactive:Chaser']] : [])
})
