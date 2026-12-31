import { afterEach, beforeAll, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

// Issue #466: what validate_project says of a Collider that takes the shape of
// the Model beside it. Its own params are in physics-param-validation.test.ts.

// A checkout without built @waica dists compiles the package sources once per
// process before its first project-component load (project-component-fallbacks.ts).
beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const ROCK = { type: 'Model', props: { src: 'src/art/rock.glb' } }
const collider = (shape: string, props = {}) => ({ type: 'Collider', props: { shape, ...props } })

/** The findings on the Colliders of a 3D scene with those entities. */
async function findingsOf(entities: unknown[], files: Record<string, string> = {}) {
  const scene = { waicaScene: 3, render: { space: '3d' }, camera: { kind: 'perspective' }, entities }
  const project = await makeProject({ 'src/scenes/main.scene.json': JSON.stringify(scene), ...files })
  roots.push(project)
  const { findings } = await validateProject(project)
  return findings.filter(({ code }) => code === 'invalid-collider-param')
}

it('accepts a mesh of the level, a mesh sensor and a hull that moves, each beside a Model with a file, and a cylinder alone', async () => {
  const findings = await findingsOf([
    { name: 'Coin', components: [collider('cylinder', { radius: 2, height: 0.1 })] },
    { name: 'Level', components: [ROCK, collider('mesh')] },
    { name: 'Zone', components: [collider('mesh', { sensor: true }), ROCK] },
    { name: 'Rock', components: [ROCK, collider('hull'), { type: 'RigidBody' }] },
  ])

  expect(findings).toEqual([])
})

it('reports a mesh beside any RigidBody, and a shape with no Model or no file to take it from', async () => {
  const findings = await findingsOf([
    { name: 'Falls', components: [ROCK, collider('mesh'), { type: 'RigidBody' }] },
    { name: 'Walks', components: [ROCK, collider('mesh'), { type: 'RigidBody', props: { type: 'kinematic' } }] },
    { name: 'Alone', components: [collider('hull')] },
    { name: 'Primitive', components: [{ type: 'Model', props: { shape: 'box' } }, collider('mesh')] },
  ])

  expect(findings.map(({ severity, ref }) => [severity, ref])).toEqual(['Falls', 'Walks', 'Alone', 'Primitive'].map((name) => ['error', `${name}:Collider.shape`]))
  expect(findings[0]?.message).toContain('"hull" for something that moves')
  expect(findings[2]?.message).toContain('no Model with a src')
})

it('judges what a prefab and its overrides end up as', async () => {
  const prefab = JSON.stringify({ waicaPrefab: 1, type: 'object', components: [ROCK, { type: 'Collider' }, { type: 'RigidBody' }] })
  const findings = await findingsOf(
    [
      { name: 'Fine', prefab: 'objects/rock', overrides: { Collider: { shape: 'hull' } } },
      { name: 'Meshed', prefab: 'objects/rock', overrides: { Collider: { shape: 'mesh' } } },
      { name: 'Emptied', prefab: 'objects/rock', overrides: { Collider: { shape: 'hull' }, Model: { src: '' } } },
    ],
    { 'src/objects/rock.object.json': prefab },
  )

  expect(findings.map(({ ref }) => ref)).toEqual(['Meshed:Collider.shape', 'Emptied:Collider.shape'])
})
