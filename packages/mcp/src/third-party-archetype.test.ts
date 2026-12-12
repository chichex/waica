import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { mkdir, readdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { createWaicaMcpServer } from './server.js'
import { cleanup, jsonResult, readJson, stubPackage, tempDir, writeTree } from './test-helpers.js'
import { archetypePackageFindings, thirdPartyArchetypeProblems } from './third-party-archetype.js'

// Issue #303 (ADR 0051): an archetype package waica does not ship, created,
// validated, described and scaffolded through the MCP. The package is the
// template every third-party archetype starts from, templates/archetype.

const TEMPLATE = fileURLToPath(new URL('../../../templates/archetype', import.meta.url))
const PACKAGE = 'waica-archetype-arena'

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

/** A folder holding only the install of the template: package.json declaring it, and node_modules linking it, as `npm install` of a local package leaves it. */
async function installedFolder(name = 'arena-game', dependencies: Record<string, string> = { [PACKAGE]: '^1.0.0' }): Promise<string> {
  const parent = await tempDir()
  roots.push(parent)
  const folder = path.join(parent, name)
  await writeTree(folder, { 'package.json': JSON.stringify({ name, version: '1.0.0', type: 'commonjs', dependencies }) })
  await mkdir(path.join(folder, 'node_modules'), { recursive: true })
  await symlink(TEMPLATE, path.join(folder, 'node_modules', PACKAGE), 'dir')
  return folder
}

/**
 * The template as a package of its own beside the folder, linked in as a
 * `file:` install links it, with the package.json (and any extra files) a
 * test chooses; its modules and art stay links to the template's.
 */
async function reshapedInstall(folder: string, packageJson: Record<string, unknown>, extra: Record<string, string> = {}): Promise<void> {
  const root = `${folder}-package`
  await mkdir(root)
  for (const entry of ['manifest.js', 'bobber.js', 'index.js', 'assets']) await symlink(path.join(TEMPLATE, entry), path.join(root, entry))
  await writeTree(root, { 'package.json': JSON.stringify({ name: PACKAGE, version: '1.0.0', type: 'module', ...packageJson }), ...extra })
  await unlink(path.join(folder, 'node_modules', PACKAGE))
  await symlink(root, path.join(folder, 'node_modules', PACKAGE), 'dir')
}

async function withClient<T>(use: (call: (name: string, args: Record<string, unknown>) => Promise<Awaited<ReturnType<Client['callTool']>>>) => Promise<T>): Promise<T> {
  const server = createWaicaMcpServer()
  const client = new Client({ name: 'waica-mcp-test', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  try {
    return await use((name, args) => client.callTool({ name, arguments: args }))
  } finally {
    await client.close()
    await server.close()
  }
}

/** The tool error a failed call answered with. */
function errorOf(result: Awaited<ReturnType<Client['callTool']>>): { code: string; message: string } {
  expect(result.isError).toBe(true)
  return jsonResult(result).error as { code: string; message: string }
}

describe('create_project with archetype_package', () => {
  it('fills the folder around the installed package and names it in src/game.json', async () => {
    const folder = await installedFolder()
    const created = await withClient(async (call) => jsonResult(await call('create_project', { project_path: folder, archetype_package: PACKAGE })))

    expect(created.createdFiles).toEqual(expect.arrayContaining(['package.json', 'src/game.json', 'src/main.ts', 'src/characters/player.character.json', 'src/objects/gem.object.json', 'src/tiles/floor.tile.json', 'src/ui/gem-counter.html', 'src/art/hero.png']))
    expect(await readJson(path.join(folder, 'src/game.json'))).toMatchObject({ archetype: 'arena', archetypePackage: PACKAGE })
    const pkg = await readJson<{ type: string; dependencies: Record<string, string> }>(path.join(folder, 'package.json'))
    // The spec the person installed is kept; the template's fields (type: module) win over npm init's.
    expect(pkg.type).toBe('module')
    expect(pkg.dependencies[PACKAGE]).toBe('^1.0.0')
    expect(Object.keys(pkg.dependencies)).toEqual(expect.arrayContaining(['@waica/engine', '@waica/behaviors']))
    expect(await readFile(path.join(folder, 'src/main.ts'), 'utf8')).toContain(`import { ARCHETYPE } from '${PACKAGE}'`)
    // The prefabs name the art the folder now holds, not the package's uris.
    const gem = await readFile(path.join(folder, 'src/objects/gem.object.json'), 'utf8')
    expect(gem).toContain('"src/art/gem.png"')
    expect(await readFile(path.join(folder, 'src/art/gem.png'))).toEqual(await readFile(path.join(TEMPLATE, 'assets/gem.png')))
  }, 60_000)

  it('writes a demo validate_project accepts without a single error, and a blank start without the demo’s files', async () => {
    const demo = await installedFolder('arena-demo')
    const blank = await installedFolder('arena-blank')
    const [demoReport, blankFiles] = await withClient(async (call) => {
      await call('create_project', { project_path: demo, archetype_package: PACKAGE })
      const report = jsonResult(await call('validate_project', { project_path: demo }))
      const created = jsonResult(await call('create_project', { project_path: blank, start: 'blank', archetype_package: PACKAGE }))
      return [report, created.createdFiles as string[]] as const
    })

    const findings = demoReport.findings as Array<{ severity: string }>
    expect(findings.filter((finding) => finding.severity === 'error')).toEqual([])
    expect(demoReport.ok).toBe(true)
    expect(blankFiles.filter((file) => file.startsWith('src/art/') || file.startsWith('src/objects/'))).toEqual([])
  }, 120_000)

})

// Review of PR #330: the install's own settings outlive the Project around it.
describe("create_project with archetype_package around the person's install", () => {
  it('keeps the fields of the installed package.json the template does not set, and its scripts beside the template’s', async () => {
    const folder = await installedFolder()
    const installed = await readJson<Record<string, unknown>>(path.join(folder, 'package.json'))
    const extra = { packageManager: 'pnpm@11.4.0', overrides: { three: '0.185.1' }, pnpm: { onlyBuiltDependencies: [] }, scripts: { lint: 'eslint .', dev: 'mine' } }
    await writeFile(path.join(folder, 'package.json'), JSON.stringify({ ...installed, ...extra }))
    await withClient(async (call) => jsonResult(await call('create_project', { project_path: folder, archetype_package: PACKAGE })))

    const pkg = await readJson<Record<string, unknown> & { scripts: Record<string, string> }>(path.join(folder, 'package.json'))
    expect(pkg).toMatchObject({ packageManager: extra.packageManager, overrides: extra.overrides, pnpm: extra.pnpm, type: 'module' })
    expect(pkg.scripts.lint).toBe('eslint .')
    expect(pkg.scripts.dev).not.toBe('mine')
  }, 60_000)
})

describe('a Project of a third-party archetype through the other file tools', () => {
  it('describes the package’s archetype and scaffolds a character with its roles', async () => {
    const folder = await installedFolder()
    const [described, scaffolded] = await withClient(async (call) => {
      await call('create_project', { project_path: folder, archetype_package: PACKAGE })
      return [
        jsonResult(await call('describe_archetype', { project_path: folder })),
        jsonResult(await call('scaffold_prefab', { project_path: folder, type: 'character', name: 'rival' })),
      ] as const
    })

    expect(described.activeArchetype).toBe('arena')
    expect(described.archetype).toMatchObject({ id: 'arena', label: 'Gem arena' })
    expect(scaffolded).toMatchObject({ path: 'src/characters/rival.character.json', created: true })
    expect(JSON.stringify(await readJson(path.join(folder, 'src/characters/rival.character.json')))).toContain('"role":"player"')
  }, 60_000)

})

describe('create_project with archetype_package refusing', () => {
  it('never downloads: a package the folder has not installed is a clear error', async () => {
    const folder = await installedFolder('no-install', { 'waica-archetype-elsewhere': '^1.0.0' })
    const error = await withClient(async (call) => errorOf(await call('create_project', { project_path: folder, archetype_package: 'waica-archetype-elsewhere' })))

    expect(error.code).toBe('archetype-package-missing')
    expect(error.message).toContain('npm install waica-archetype-elsewhere')
    expect(error.message).toContain('never downloads')
    expect(await readdir(folder)).toEqual(['node_modules', 'package.json'])
  })

  it('names every problem of a package that is not an archetype of the format, and writes nothing', async () => {
    const folder = await installedFolder('broken', { 'waica-archetype-broken': '^1.0.0' })
    await stubPackage(folder, 'waica-archetype-broken', { manifest: 'module.exports = { ARCHETYPE: { id: "platformer", label: "Broken" } }\n' })
    const error = await withClient(async (call) => errorOf(await call('create_project', { project_path: folder, archetype_package: 'waica-archetype-broken' })))

    expect(error.code).toBe('invalid-archetype')
    expect(error.message).toContain('waica-archetype-broken is not a valid archetype package')
    expect(error.message).toContain('- waicaArchetype must be 1')
    expect(error.message).toContain(`- id "platformer" is a shipped archetype's`)
    expect(await readdir(folder)).toEqual(['node_modules', 'package.json'])
  })

})

// Review of PR #330: what the editor accepts, the MCP accepts, and a key never writes outside the Project.
describe('create_project with archetype_package, as the editor reads the package', () => {
  it('loads a ./manifest export that only names the import condition, as the editor does', async () => {
    const folder = await installedFolder('import-only')
    await reshapedInstall(folder, { exports: { '.': './index.js', './manifest': { import: './manifest.js' } } })
    const created = await withClient(async (call) => jsonResult(await call('create_project', { project_path: folder, archetype_package: PACKAGE })))

    expect(created.createdFiles).toEqual(expect.arrayContaining(['src/game.json', 'src/objects/gem.object.json']))
  }, 60_000)

  it('refuses a manifest whose prefab key climbs out of src/, and writes nothing anywhere', async () => {
    const folder = await installedFolder('escape')
    const arena = pathToFileURL(path.join(TEMPLATE, 'manifest.js')).href
    const escape = `import { ARCHETYPE as ARENA } from ${JSON.stringify(arena)}
export const ARCHETYPE = { ...ARENA, prefabs: { ...ARENA.prefabs, '../../escape': ARENA.prefabs['objects/gem'] } }
`
    await reshapedInstall(folder, { exports: { './manifest': './escape.js' } }, { 'escape.js': escape })
    const error = await withClient(async (call) => errorOf(await call('create_project', { project_path: folder, archetype_package: PACKAGE })))

    expect(error.code).toBe('invalid-archetype')
    expect(error.message).toContain('- prefabs key "../../escape" must be a relative path that stays in src/')
    expect(await readdir(folder)).toEqual(['node_modules', 'package.json'])
    expect((await readdir(path.dirname(folder))).sort()).toEqual(['escape', 'escape-package'])
  })
})

describe('create_project with archetype_package refusing its input', () => {
  it.each([
    [{ archetype_package: '@waica/archetype-topdown' }, 'ships with waica'],
    [{ archetype_package: '../escape' }, 'is not a package name'],
    [{ archetype_package: PACKAGE, archetype: 'arena' }, 'not both'],
  ])('refuses %j', async (args, message) => {
    const folder = await installedFolder()
    const error = await withClient(async (call) => errorOf(await call('create_project', { project_path: folder, ...args })))

    expect(error.code).toBe('invalid-input')
    expect(error.message).toContain(message)
  })

  it('refuses a folder that holds more than the install, and one whose package.json does not declare the package', async () => {
    const crowded = await installedFolder('crowded')
    await writeFile(path.join(crowded, 'notes.txt'), 'mine\n')
    const undeclared = await installedFolder('undeclared', {})
    const [first, second] = await withClient(async (call) => [
      errorOf(await call('create_project', { project_path: crowded, archetype_package: PACKAGE })),
      errorOf(await call('create_project', { project_path: undeclared, archetype_package: PACKAGE })),
    ])

    expect(first.message).toContain('found: notes.txt')
    expect(second.message).toContain(`package.json does not declare ${PACKAGE}`)
  })
})

describe('validate_project with a third-party archetype', () => {
  it('fails clearly when src/game.json names a package the Project has not installed', async () => {
    const folder = await installedFolder()
    await withClient(async (call) => call('create_project', { project_path: folder, archetype_package: PACKAGE }))
    const game = await readJson<Record<string, unknown>>(path.join(folder, 'src/game.json'))
    await writeFile(path.join(folder, 'src/game.json'), JSON.stringify({ ...game, archetypePackage: 'waica-archetype-gone' }))
    const error = await withClient(async (call) => errorOf(await call('validate_project', { project_path: folder })))

    expect(error.code).toBe('archetype-package-missing')
  }, 60_000)

  it('reports a package src/game.json names that package.json does not declare', () => {
    const game = { archetype: 'arena', archetypePackage: PACKAGE }
    expect(archetypePackageFindings(game, { dependencies: { [PACKAGE]: '1.0.0' } })).toEqual([])
    expect(archetypePackageFindings(game, { devDependencies: { [PACKAGE]: '1.0.0' } })).toEqual([])
    expect(archetypePackageFindings({ archetype: 'topdown', archetypePackage: '@waica/archetype-topdown' }, {})).toEqual([])
    expect(archetypePackageFindings(game, { dependencies: {} })).toEqual([
      expect.objectContaining({ severity: 'error', code: 'archetype-package-undeclared', file: 'package.json', ref: PACKAGE }),
    ])
  })

  it('holds the package’s manifest to the id src/game.json names', () => {
    expect(thirdPartyArchetypeProblems({ id: 'arena' }, 'gems')).toContain('id is "arena", but src/game.json names the archetype "gems"')
  })
})

describe('third-party archetype documentation (ADR 0051)', () => {
  it('says in the MCP README that waica never downloads an archetype, how to create one, and what each error means', async () => {
    const readme = await readFile(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8')

    expect(readme).toContain('**waica never downloads an archetype**')
    for (const term of ['`archetype_package`', '`archetypePackage`', '`invalid-archetype`', '`archetype-package-missing`', '`archetype-package-undeclared`']) {
      expect(readme).toContain(term)
    }
    expect(readme).toMatch(/third-party archetype is code/i)
  })
})
