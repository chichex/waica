import * as behaviors from '@waica/behaviors'
import * as engine from '@waica/engine'
import { Component } from '@waica/engine'
import { describe, expect, it, vi } from 'vitest'
import { MemFS } from '../fs/project-fs'
import { loadPackageArchetype, PACKAGE_MODULE_SPECIFIERS, type PackageArchetypeDeps, type PackageModuleRunner, type TrustRequest } from './package-archetype'
import { rewriteImports } from './play-code'
import packageJson from '../../../../templates/archetype/package.json?raw'
import manifestJs from '../../../../templates/archetype/manifest.js?raw'
import bobberJs from '../../../../templates/archetype/bobber.js?raw'
import heroPng from '../../../../templates/archetype/assets/hero.png?inline'
import gemPng from '../../../../templates/archetype/assets/gem.png?inline'
import floorPng from '../../../../templates/archetype/assets/floor.png?inline'
import guide from '../../../../docs/archetype-packages.md?raw'

// Issue #303 (ADR 0051): the editor loads a third-party archetype from the
// Project's own install. The package is templates/archetype, run for real:
// each module becomes a data URL, so its @waica imports reach the same engine
// instance this test imports, as the play runner's shims do in the editor.

const PACKAGE = 'waica-archetype-arena'
const SOURCES: Readonly<Record<string, string>> = { 'package.json': packageJson, 'manifest.js': manifestJs, 'bobber.js': bobberJs }
const ART: Readonly<Record<string, string>> = { 'hero.png': heroPng, 'gem.png': gemPng, 'floor.png': floorPng }

function base64(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
}

/** The bytes a base64 data URL holds. */
function bytesOf(dataUrl: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (char) => char.charCodeAt(0))
}

function dataModule(js: string): string {
  return `data:text/javascript;base64,${base64(new TextEncoder().encode(js))}`
}

/** A module re-exporting `instance`, the way play-runner.ts shims the editor's packages. */
function shim(name: string, instance: object): string {
  ;(globalThis.__waicaPlayModules ??= {})[name] = instance
  const bindings = Object.keys(instance).filter((key) => key !== 'default')
  return dataModule(`const m = globalThis.__waicaPlayModules[${JSON.stringify(name)}]\nexport const { ${bindings.join(', ')} } = m\n`)
}

const SHIMS = { '@waica/engine': shim('@waica/engine', engine), '@waica/behaviors': shim('@waica/behaviors', behaviors) }

const dataRunner: PackageModuleRunner = {
  createModule: (js, imports) => dataModule(rewriteImports(js, { ...SHIMS, ...imports })),
  execute: async (url) => (await import(/* @vite-ignore */ url)) as Record<string, unknown>,
  assetUrl: (bytes, type) => `data:${type};base64,${base64(bytes)}`,
}

/** The template's files, under node_modules/<name>/ as an install puts them; `edit` changes one before it is stored. */
function installedFiles(name = PACKAGE, edit: (file: string, text: string) => string = (_file, text) => text): Record<string, string> {
  const files: Record<string, string> = {}
  for (const [file, text] of Object.entries(SOURCES)) files[`node_modules/${name}/${file}`] = edit(file, text)
  return files
}

/** A memory Project with the template installed, its art included as bytes. */
async function project(name: string, files: Record<string, string> = installedFiles()): Promise<MemFS> {
  const fs = new MemFS(name, files)
  for (const [art, dataUrl] of Object.entries(ART)) await fs.writeFile(`node_modules/${PACKAGE}/assets/${art}`, bytesOf(dataUrl))
  return fs
}

function deps(trust: (request: TrustRequest) => boolean = () => true): PackageArchetypeDeps {
  return { runner: dataRunner, trust, builtInIds: ['platformer', 'topdown', 'isometric', 'third-person'] }
}

const REQUEST = { packageName: PACKAGE, archetypeId: 'arena' }

describe('loadPackageArchetype', () => {
  it('runs the package’s manifest with the editor’s engine, and serves its art from the install', async () => {
    const manifest = await loadPackageArchetype(await project('arena-a'), REQUEST, deps())

    expect(manifest).toMatchObject({ waicaArchetype: 1, id: 'arena', label: 'Gem arena', space: '2d' })
    expect(manifest.registry.components.Bobber?.prototype).toBeInstanceOf(Component)
    expect(Object.keys(manifest.artUrls ?? {}).sort()).toEqual(['floor.png', 'gem.png', 'hero.png'])
    expect(manifest.artUrls?.['gem.png']).toMatch(/^data:image\/png;base64,/)
    expect(manifest.registry.resolveAsset?.('arena:gem')).toBe(manifest.artUrls?.['gem.png'])
    expect(manifest.palette.map((item) => item.label)).toEqual(['player', 'gem', 'floor'])
  })

  it('asks once per project and version, names the package, and runs nothing the person does not trust', async () => {
    const trust = vi.fn((request: TrustRequest) => request.packageName !== PACKAGE)
    await expect(loadPackageArchetype(await project('arena-b'), REQUEST, deps(trust))).rejects.toThrowError(`${PACKAGE} 1.0.0 was not trusted, so its code did not run`)
    expect(trust).toHaveBeenCalledWith({ project: 'memory:arena-b', packageName: PACKAGE, version: '1.0.0' })

    const execute = vi.fn((url: string) => dataRunner.execute(url))
    const counted = { ...deps(), runner: { ...dataRunner, execute } }
    const fs = await project('arena-c')
    const first = await loadPackageArchetype(fs, REQUEST, counted)
    const second = await loadPackageArchetype(fs, REQUEST, { ...counted, trust: () => false })
    // Loaded once: the same manifest, its classes registered once, no second question.
    expect(second).toBe(first)
    expect(execute).toHaveBeenCalledTimes(1)
  })

})

describe('loadPackageArchetype refusing a package', () => {
  it('says to install a package the project does not have, and never fetches it', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await expect(loadPackageArchetype(new MemFS('empty', {}), REQUEST, deps())).rejects.toThrowError(
      `${PACKAGE} is not installed in this project (node_modules/${PACKAGE}/package.json is missing). Install it in the project folder (npm install); waica never downloads an archetype.`,
    )
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('names every problem of a manifest that is not of the format', async () => {
    const broken = installedFiles(PACKAGE, (file, text) =>
      file === 'manifest.js' ? text.replace('waicaArchetype: 1,', 'waicaArchetype: 2,').replace("id: 'arena',", "id: 'topdown',") : text,
    )
    const error = await loadPackageArchetype(await project('arena-d', broken), { packageName: PACKAGE, archetypeId: 'arena' }, deps()).catch((caught: unknown) => caught)

    expect(String(error)).toContain(`${PACKAGE} 1.0.0 is not a valid archetype package:`)
    expect(String(error)).toContain('- waicaArchetype must be 1, the format this engine reads (found 2)')
    expect(String(error)).toContain(`- id "topdown" is a shipped archetype's`)
    expect(String(error)).toContain('- id is "topdown", but src/game.json names the archetype "arena"')
  })

  it('refuses an import the editor cannot provide, and a package without a manifest entry', async () => {
    const importsLodash = installedFiles(PACKAGE, (file, text) => (file === 'bobber.js' ? `import 'lodash'\n${text}` : text))
    await expect(loadPackageArchetype(await project('arena-e', importsLodash), REQUEST, deps())).rejects.toThrowError(
      `${PACKAGE}/bobber.js imports "lodash": an archetype's manifest entry may import only its own files and @waica/engine, @waica/behaviors, three, three/webgpu, three/tsl`,
    )
    const noEntry = installedFiles(PACKAGE, (file, text) => (file === 'package.json' ? JSON.stringify({ name: PACKAGE, version: '1.0.0', exports: { '.': './index.js' } }) : text))
    await expect(loadPackageArchetype(await project('arena-f', noEntry), REQUEST, deps())).rejects.toThrowError(`${PACKAGE} exports no "./manifest" entry`)
  })

  it('reports art the manifest lists but the package lacks', async () => {
    const fs = new MemFS('arena-g', installedFiles())
    await expect(loadPackageArchetype(fs, REQUEST, deps())).rejects.toThrowError('- assets/hero.png is missing, though art lists it')
  })
})

// Review of PR #330: what only looks like an import must not refuse a package Node loads.
describe("loadPackageArchetype reading a package's code", () => {
  it('loads a package whose exports and closing braces hold strings', async () => {
    const code = [
      `export const ARENA_ID = 'arena'`,
      `export function kindRank(kind) {`,
      `  if (kind === 'image') {`,
      `    return 1`,
      `  } else if (kind === 'sound') {`,
      `    return 2`,
      `  }`,
      `  return [{ kind }].map((row) => {`,
      `    return row`,
      `  }).filter((row) => row.kind === 'model').length`,
      `}`,
      ``,
    ].join('\n')
    const withCode = installedFiles(PACKAGE, (file, text) => (file === 'manifest.js' ? `${text}\n${code}` : text))
    const manifest = await loadPackageArchetype(await project('arena-h', withCode), REQUEST, deps())
    expect(manifest.id).toBe('arena')
  })

  it('loads a package whose JSDoc types name a file through import(), a missing one or one that imports it back', async () => {
    const jsdoc = `/** @param {import('./types.js').BobOptions} options */\n/** @typedef {import('./manifest.js').ARCHETYPE} Arena */\n`
    const withTypes = installedFiles(PACKAGE, (file, text) => (file === 'bobber.js' ? `${jsdoc}${text}` : text))
    const manifest = await loadPackageArchetype(await project('arena-i', withTypes), REQUEST, deps())
    expect(manifest.id).toBe('arena')
  })
})

describe('the archetype packages guide (ADR 0051)', () => {
  it('lists every bare import the editor provides, and says waica never downloads an archetype', () => {
    for (const specifier of PACKAGE_MODULE_SPECIFIERS) expect(guide).toContain(`\`${specifier}\``)
    expect(guide).toContain('**waica never downloads an archetype.**')
  })
})
