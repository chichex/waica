import { readFile } from 'node:fs/promises'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { projectModelRefs } from './model-reference-validation.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ProjectValidationReport } from './validation.js'

// A checkout without built @waica dists compiles the package sources once per
// process before its first project-component load (project-component-fallbacks.ts).
beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const GLB = new Uint8Array([0x67, 0x6c, 0x54, 0x46])

function threeD(entities: unknown[]): string {
  return JSON.stringify({
    waicaScene: 3,
    render: { space: '3d' },
    camera: { kind: 'perspective' },
    entities,
  })
}

const model = (props: Record<string, unknown>) => ({ name: 'Tree', components: [{ type: 'Model', props }] })

const CODES = new Set(['missing-model', 'model-shape-ignored', 'unsupported-model-extension'])

async function validated(files: Record<string, string | Uint8Array>): Promise<ProjectValidationReport> {
  const project = await makeProject(files)
  roots.push(project)
  return validateProject(project)
}

async function modelFindings(files: Record<string, string | Uint8Array>) {
  return (await validated(files)).findings.filter((finding) => CODES.has(finding.code))
}

describe('Model.src references (CA-15)', () => {
  it('accepts a .glb or .gltf directly under src/art, and an empty src', async () => {
    const findings = await modelFindings({
      'src/art/tree.glb': GLB,
      'src/art/rock.gltf': '{}',
      'src/scenes/main.scene.json': threeD([
        model({ src: 'src/art/tree.glb' }),
        { ...model({ src: 'src/art/rock.gltf' }), name: 'Rock' },
        { ...model({ shape: 'sphere' }), name: 'Ball' },
      ]),
    })
    expect(findings).toEqual([])
  })

  it('reports a missing file as an error naming the component, the param and the value', async () => {
    const findings = await modelFindings({
      'src/scenes/main.scene.json': threeD([model({ src: 'src/art/gone.glb' })]),
    })
    expect(findings).toEqual([
      {
        severity: 'error',
        code: 'missing-model',
        message: 'Component "Model" param "src" references missing model "src/art/gone.glb".',
        file: 'src/scenes/main.scene.json',
        ref: 'Model.src',
      },
    ])
  })

})

describe('Model.src references, what is not blessed (CA-15)', () => {
  it('does not bless a model one folder deeper, under public/, or of another extension', async () => {
    const findings = await modelFindings({
      'src/art/deep/tree.glb': GLB,
      'public/tree.glb': GLB,
      'src/art/tree.png': GLB,
      'src/scenes/main.scene.json': threeD([
        model({ src: 'src/art/deep/tree.glb' }),
        { ...model({ src: 'public/tree.glb' }), name: 'B' },
        { ...model({ src: 'src/art/tree.png' }), name: 'C' },
      ]),
    })
    expect(findings.map((finding) => finding.code)).toEqual(['missing-model', 'missing-model', 'missing-model'])
  })

  it('checks a prefab\'s Model too, reporting it at the prefab file', async () => {
    const findings = await modelFindings({
      'src/objects/tree.object.json': JSON.stringify({
        waicaPrefab: 1,
        type: 'object',
        components: [{ type: 'Model', props: { src: 'src/art/gone.glb' } }],
      }),
    })
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ code: 'missing-model', file: 'src/objects/tree.object.json', ref: 'Model.src' })
  })
})

describe('Model with both src and shape (inference 10)', () => {
  it('warns that src wins when a scene declares both', async () => {
    const findings = await modelFindings({
      'src/art/tree.glb': GLB,
      'src/scenes/main.scene.json': threeD([model({ src: 'src/art/tree.glb', shape: 'sphere' })]),
    })
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ severity: 'warning', code: 'model-shape-ignored', ref: 'Tree' })
  })

  it('stays quiet when the shape is the default box, which an editor cannot remove from an inline component', async () => {
    const findings = await modelFindings({
      'src/art/tree.glb': GLB,
      'src/scenes/main.scene.json': threeD([model({ src: 'src/art/tree.glb', shape: 'box' })]),
    })
    expect(findings).toEqual([])
  })

  it('warns for every non-default shape beside a src: sphere and plane', async () => {
    const findings = await modelFindings({
      'src/art/tree.glb': GLB,
      'src/scenes/main.scene.json': threeD([
        model({ src: 'src/art/tree.glb', shape: 'plane' }),
        { ...model({ src: 'src/art/tree.glb', shape: 'sphere' }), name: 'Ball' },
      ]),
    })
    expect(findings.map((finding) => finding.code)).toEqual(['model-shape-ignored', 'model-shape-ignored'])
  })

  it('stays quiet when only one of them is declared', async () => {
    const findings = await modelFindings({
      'src/art/tree.glb': GLB,
      'src/scenes/main.scene.json': threeD([model({ src: 'src/art/tree.glb' }), { ...model({ shape: 'box' }), name: 'B' }]),
    })
    expect(findings).toEqual([])
  })
})

describe('a model that requires a glTF extension the engine does not support (issue #477)', () => {
  const rock = (extensions: Record<string, string[]>): Record<string, string> => ({
    'src/art/rock.gltf': JSON.stringify({ asset: { version: '2.0' }, ...extensions }),
    'src/scenes/main.scene.json': threeD([model({ src: 'src/art/rock.gltf' })]),
  })

  it('is an error for each one, naming the file and the extension', async () => {
    const required = ['ACME_fur', 'KHR_draco_mesh_compression', 'KHR_texture_basisu', 'ACME_moss']
    const findings = await modelFindings(rock({ extensionsUsed: required, extensionsRequired: required }))
    const messageOf = (extension: string): string =>
      `Component "Model" param "src" references "src/art/rock.gltf", which requires the glTF extension "${extension}": the engine does not support it, so the model does not load. Export the file without it.`
    const finding = { severity: 'error', code: 'unsupported-model-extension', file: 'src/scenes/main.scene.json', ref: 'Model.src' }
    expect(findings).toEqual(['ACME_fur', 'ACME_moss'].map((extension) => ({ ...finding, message: messageOf(extension) })))
  })

  it('is fine when the file only uses it', async () => {
    expect(await modelFindings(rock({ extensionsUsed: ['ACME_fur', 'ACME_moss'] }))).toEqual([])
  })

  it('is not one with KTX2 textures, alone or beside a compressed shape (issue #483)', async () => {
    const fixture = async (name: string) => new Uint8Array(await readFile(new URL(`../../engine/fixtures/${name}`, import.meta.url)))
    const findings = await modelFindings({
      'src/art/color.glb': await fixture('panel-etc1s.glb'),
      'src/art/both.glb': await fixture('panel-uastc-meshopt.glb'),
      'src/scenes/main.scene.json': threeD([model({ src: 'src/art/color.glb' }), { ...model({ src: 'src/art/both.glb' }), name: 'Both' }]),
    })
    expect(findings).toEqual([])
  })
})

describe('a compressed model (issue #477)', () => {
  /** Every finding of a project whose rig is the given fixture: one good clip and bone, and one it lacks of each. */
  const findingsOf = async (fixture: string) => {
    const animator = (initialClip: string) => ({ type: 'Animator', props: { initialClip } })
    const rig = { type: 'Model', props: { src: 'src/art/rig.glb' } }
    const { findings } = await validated({
      'src/art/rig.glb': new Uint8Array(await readFile(new URL(`../../engine/fixtures/${fixture}`, import.meta.url))),
      'src/scenes/main.scene.json': threeD([
        { name: 'Hero', components: [rig, animator('walk')] },
        { name: 'Boot', parent: 'Hero', bone: 'leg.L' },
        { name: 'Villain', components: [rig, animator('Fly')] },
        { name: 'Sword', parent: 'Villain', bone: 'hand.R' },
      ]),
    })
    return findings
  }

  it.each(['rig-draco.glb', 'rig-meshopt.glb'])('has its clips and bones checked as the plain one, with no browser: %s', async (fixture) => {
    const plain = await findingsOf('rig.glb')
    const checked = plain.filter(({ code }) => code === 'missing-clip' || code === 'unknown-bone').map(({ code, ref }) => [code, ref])

    expect(checked).toHaveLength(2)
    expect(checked).toEqual(expect.arrayContaining([['missing-clip', 'Animator.initialClip'], ['unknown-bone', 'Sword']]))
    expect(await findingsOf(fixture)).toEqual(plain)
  })
})

describe('projectModelRefs (CA-15)', () => {
  it('lists the archetype\'s model art by registry uri and the project\'s own .glb/.gltf by path', async () => {
    const project = await makeProject({ 'src/art/tree.glb': GLB, 'src/art/hero.png': GLB, 'src/art/sub/deep.glb': GLB })
    roots.push(project)

    const refs = await projectModelRefs(project, [
      { file: 'tree.glb', uri: 'waica:tree', kind: 'model' },
      { file: 'hero.png', uri: 'waica:hero', kind: 'image' },
    ])

    expect([...refs].sort()).toEqual(['src/art/tree.glb', 'waica:tree'])
  })
})
