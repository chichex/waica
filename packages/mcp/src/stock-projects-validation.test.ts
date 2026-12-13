import { cp, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, createAndValidateDemo, tempDir, writeTree } from './test-helpers.js'
import { validateProject } from './validation.js'

// Every project waica ships validates with no finding at all (issues #337 and
// #338): an author must be able to read any finding as something they did.

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const repository = fileURLToPath(new URL('../../../', import.meta.url))
const ARCHETYPES = ['platformer', 'topdown', 'isometric', 'third-person'] as const

/** The editor's template folder as a project: it ships a package.json.tpl, and every src file the wizard or sync-scene writes. */
async function editorTemplate(): Promise<string> {
  const project = await tempDir()
  roots.push(project)
  const template = path.join(repository, 'packages/editor/template')
  await cp(path.join(template, 'src'), path.join(project, 'src'), { recursive: true })
  const manifest = (await readFile(path.join(template, 'package.json.tpl'), 'utf8'))
    .replaceAll('__PROJECT_NAME__', 'template')
    .replaceAll('__WAICA_VERSION__', '0.0.0')
    .replaceAll('__ARCHETYPE_PACKAGE__', '@waica/archetype-platformer')
  await writeTree(project, { 'package.json': manifest })
  return project
}

// Each case loads a whole Project cold, its packages included: over Vitest's 5 s
// default on a CI runner.
const PROJECT_LOAD_MS = 30_000

describe('stock projects', { timeout: PROJECT_LOAD_MS }, () => {
  it.each(ARCHETYPES)('the %s demo create_project writes has no finding', async (archetype) => {
    const { findings } = await createAndValidateDemo(archetype, roots)

    expect(findings).toEqual([])
  })

  it.each(ARCHETYPES)('examples/%s has no finding', async (archetype) => {
    const { findings } = await validateProject(path.join(repository, 'examples', archetype))

    // Inside this monorepo the platformer example's own state module resolves
    // @waica/* to TypeScript sources Node cannot execute; an installed Project
    // resolves them to dist. That note is about where it runs, not the example.
    const isMonorepoNote = ({ code, file }: (typeof findings)[number]): boolean =>
      archetype === 'platformer' && code === 'component-load-unsupported' && file === 'src/states/dash.ts'
    expect(findings.filter((finding) => !isMonorepoNote(finding))).toEqual([])
  })

  it("the editor's project template has no finding", async () => {
    const { findings } = await validateProject(await editorTemplate())

    expect(findings).toEqual([])
  })
})
