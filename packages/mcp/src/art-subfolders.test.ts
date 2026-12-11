import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, createAndValidateDemo, makeProject } from './test-helpers.js'
import { validateProject, type ValidationFinding } from './validation.js'

// Same guard as param-reference-validation.test.ts: the package sources compile
// once, outside any test's own timeout.
beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
const mainTs = (glob: string): string => `const artFiles = import.meta.glob<string>('${glob}', { eager: true })\n`
const prefab = (type: string, props: Record<string, unknown>): string =>
  JSON.stringify({ waicaPrefab: 1, type: 'object', components: [{ type, props }] })

const FILES = {
  'src/art/enemies/slime.png': BYTES,
  'src/art/props/rock.gltf': JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'rock.bin' }] }),
  'src/art/sfx/deep/hit.ogg': BYTES,
  'src/art/.cache/hidden.png': BYTES,
  'src/components/noise.ts': `
import { Component, type ParamsSpec } from '@waica/engine'
export class Noise extends Component {
  static componentName = 'Noise'
  static params: ParamsSpec = { sound: { ref: 'sound' } }
  sound = ''
}
`,
  'src/objects/a.object.json': prefab('Sprite', { texture: 'src/art/enemies/slime.png' }),
  'src/objects/b.object.json': prefab('Model', { src: 'src/art/props/rock.gltf' }),
  'src/objects/c.object.json': prefab('Noise', { sound: 'src/art/sfx/deep/hit.ogg' }),
  'src/objects/d.object.json': prefab('Sprite', { texture: 'src/art/.cache/hidden.png' }),
}

const CODES = new Set(['missing-texture', 'missing-model', 'missing-sound', 'gltf-external-resource'])

async function artFindings(main: string): Promise<ValidationFinding[]> {
  const project = await makeProject({ ...FILES, 'src/main.ts': main })
  roots.push(project)
  const { findings } = await validateProject(project)
  return findings.filter((finding) => CODES.has(finding.code))
}

const summary = (findings: ValidationFinding[]): string[] =>
  findings.map((finding) => `${finding.code} ${finding.file}`).sort()

it('resolves art in subfolders when src/main.ts globs them, hidden folders excepted', async () => {
  expect(summary(await artFindings(mainTs('./art/**/*')))).toEqual([
    'gltf-external-resource src/art/props/rock.gltf',
    'missing-texture src/objects/d.object.json',
  ])
})

it('reports art in subfolders and names the glob to change when src/main.ts globs one level', async () => {
  const findings = await artFindings(mainTs('./art/*'))

  expect(summary(findings)).toEqual([
    'missing-model src/objects/b.object.json',
    'missing-sound src/objects/c.object.json',
    'missing-texture src/objects/a.object.json',
    'missing-texture src/objects/d.object.json',
  ])
  for (const finding of findings.filter(({ file }) => file !== 'src/objects/d.object.json')) {
    expect(finding.message).toContain("change that glob to './art/**/*'")
  }
  expect(findings.find(({ file }) => file === 'src/objects/d.object.json')?.message).not.toContain('./art/**/*')
})

it('does not claim a one-level glob when src/main.ts has none to rewrite', async () => {
  const findings = await artFindings("import.meta.glob('./art/*.png')\n")
  const texture = findings.find(({ file }) => file === 'src/objects/a.object.json')

  expect(texture?.message).toContain("src/main.ts does not bundle it: glob './art/**/*' there")
  expect(texture?.message).not.toContain("globs './art/*'")
})

it('resolves demo art moved into a subfolder of a Project create_project made', async () => {
  const { project } = await createAndValidateDemo('platformer', roots)
  const prefabFile = path.join(project, 'src/objects/coin.object.json')
  await mkdir(path.join(project, 'src/art/pickups'))
  await rename(path.join(project, 'src/art/waica-coin.png'), path.join(project, 'src/art/pickups/waica-coin.png'))
  const coin = await readFile(prefabFile, 'utf8')
  await writeFile(prefabFile, coin.replaceAll('src/art/waica-coin.png', 'src/art/pickups/waica-coin.png'))

  const { findings } = await validateProject(project)

  expect(findings.filter((finding) => CODES.has(finding.code))).toEqual([])
})
