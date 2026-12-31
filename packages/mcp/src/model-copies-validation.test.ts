import { readFile } from 'node:fs/promises'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ValidationFinding } from './validation.js'

// Issue #482: the copies of a Model, checked by the engine's own rule.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const GOOD = '0 0 0 0 0 0 1 1 1;4 0 -2 0 90 0 2 2 2'
const SCENE = 'src/scenes/main.scene.json'

/** What is said of the copies of a 3D scene with these entities, in a project with a glb that has a skeleton, a glTF that has none and a prefab of each. */
async function findingsOf(entities: unknown[]): Promise<ValidationFinding[]> {
  const prefab = (props: Record<string, unknown>): string => JSON.stringify({ waicaPrefab: 1, type: 'object', components: [{ type: 'Model', props }] })
  const project = await makeProject({
    'src/art/rig.glb': new Uint8Array(await readFile(new URL('../../engine/fixtures/rig.glb', import.meta.url))),
    'src/art/tree.gltf': JSON.stringify({ asset: { version: '2.0' } }),
    'src/objects/tree.object.json': prefab({ src: 'src/art/tree.gltf', copies: GOOD }),
    [SCENE]: JSON.stringify({ waicaScene: 3, render: { space: '3d' }, camera: { kind: 'perspective' }, entities }),
  })
  roots.push(project)
  return (await validateProject(project)).findings.filter(({ code }) => code.endsWith('-model-copies'))
}

const model = (name: string, props: Record<string, unknown>) => ({ name, components: [{ type: 'Model', props }] })

describe('validate_project on the copies of a Model (issue #482)', () => {
  it('finds nothing in copies that the engine draws, of a file, of a shape and of a prefab', async () => {
    expect(await findingsOf([
      model('Meadow', { src: 'src/art/tree.gltf', copies: GOOD }), model('Crates', { shape: 'box', copies: GOOD }), model('Plain', { shape: 'box', copies: '' }),
      { name: 'Grove', prefab: 'objects/tree', overrides: { Model: { copies: '1 1 1 0 0 0 1 1 1' } } },
    ])).toEqual([])
  })

  it('reports the first bad copy, in a scene and in the override of an instance, whatever the value is', async () => {
    const error = (ref: string, problem: string) => ({ severity: 'error', code: 'invalid-model-copies', message: `Model "${ref}": no copy is drawn, because of its copies: ${problem}.`, file: SCENE, ref })

    expect(await findingsOf([
      model('Short', { shape: 'box', copies: `${GOOD};1 2 3` }), model('Null', { shape: 'box', copies: null }), model('Number', { shape: 'box', copies: 7 }),
      model('Hollow', { shape: 'box', copies: [null] }),
      { name: 'Mirrored', prefab: 'objects/tree', overrides: { Model: { copies: '0 0 0 0 0 0 -1 1 1' } } },
    ])).toEqual([
      error('Short', 'copy 3 of 3 has 3 numbers instead of 9'),
      error('Null', 'it must be a text or a list of copies; got null'),
      error('Number', 'it must be a text or a list of copies; got 7'),
      error('Hollow', 'copy 1 of 1 is null and not a { position, rotation, scale }'),
      error('Mirrored', 'copy 1 of 1 has a negative scale; what is mirrored needs a Model of its own'),
    ])
  })

  it('reports copies of a file with a skeleton, and not that file without them', async () => {
    const findings = await findingsOf([model('Crowd', { src: 'src/art/rig.glb', copies: GOOD }), model('Hero', { src: 'src/art/rig.glb' }), model('Plain', { src: 'src/art/rig.glb', copies: '' })])

    expect(findings).toEqual([{
      severity: 'error',
      code: 'skinned-model-copies',
      message: 'Model "Crowd" has copies of "src/art/rig.glb", which has a skeleton: copies are not animated, so none is drawn. Use a file without one, or a Model for each.',
      file: SCENE,
      ref: 'Crowd',
    }])
  })
})
