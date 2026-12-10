import { sceneArchetypeNeeds, type ArchetypeManifest } from '@waica/engine'
import { access, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_ARCHETYPE_ID, knownArchetype, knownArchetypeIds } from './known-archetypes.js'
import {
  PackageResolver,
  mixedSourceWarnings,
  provenanceRows,
  type Provenance,
} from './package-resolver.js'
import { assertAbsoluteProjectPath } from './project-path.js'
import { isJsonObject } from './component-metadata.js'

export type ProjectStart = 'demo' | 'blank'

export interface CreateProjectResult {
  projectPath: string
  name: string
  start: ProjectStart
  createdFiles: string[]
  nextSteps: string
  provenance: Provenance[]
  warnings: string[]
}

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url))

async function exists(target: string): Promise<boolean> {
  try {
    await access(target)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

async function templateRoot(): Promise<string> {
  const built = path.join(moduleDirectory, 'template')
  if (await exists(path.join(built, 'package.json.tpl'))) return built
  const source = path.resolve(moduleDirectory, '../../editor/template')
  if (await exists(path.join(source, 'package.json.tpl'))) return source
  throw new Error('Waica project template is missing from this MCP installation.')
}

function projectUriMap(archetype: ArchetypeManifest): Record<string, string> {
  return Object.fromEntries(archetype.art.map((art) => [art.uri, `src/art/${art.file}`]))
}

function projectJson(value: unknown, archetype: ArchetypeManifest): string {
  const uris = projectUriMap(archetype)
  return (
    JSON.stringify(
      value,
      (_key, entry: unknown) =>
        typeof entry === 'string' ? (uris[entry] ?? entry) : entry,
      2,
    ) + '\n'
  )
}

/**
 * The archetype's music uri, rewritten to this project's own src/art/ copy —
 * the same rewrite scene and prefab sound props already get, applied to the
 * one manifest field that lives outside any JSON file. Empty for a blank
 * start (no art copied) or an archetype with no music, so main.ts's
 * `musicOverride ?? ARCHETYPE.music` falls back to the archetype's own
 * "waica:" uri exactly as before. Mirrors packages/editor/src/project/template.ts's
 * musicOverride() — create-project.test.ts compares both paths byte-for-byte.
 */
function musicOverride(start: ProjectStart, archetype: ArchetypeManifest): string {
  if (start !== 'demo' || !archetype.music) return ''
  return projectUriMap(archetype)[archetype.music] ?? ''
}

/**
 * Source text for main.ts's `const musicOverride: string | undefined = ...`
 * — the bare word `undefined`, or a quoted path, never a plain '' literal:
 * an empty-string constant on one side of `??` trips TypeScript's "always
 * truthy/falsy" checks (TS2872/TS2873) once substituted in, which `undefined`
 * against a `string | undefined` annotation does not.
 */
function musicOverrideLiteral(start: ProjectStart, archetype: ArchetypeManifest): string {
  const path = musicOverride(start, archetype)
  return path ? `'${path}'` : 'undefined'
}

async function chassisFiles(
  root: string,
  name: string,
  start: ProjectStart,
  version: string,
  archetype: ArchetypeManifest,
  archetypePackage: string,
): Promise<Record<string, string | Uint8Array>> {
  const read = (relative: string): Promise<string> => readFile(path.join(root, relative), 'utf8')
  const [pkgTpl, indexHtml, mainTs, controlsText, statsJson, gameText, tsconfig, vite, readme, gitignore, params] =
    await Promise.all([
      read('package.json.tpl'),
      read('index.html'),
      read('src/main.ts'),
      read('src/controls.json'),
      read('src/stats.json'),
      read('src/game.json'),
      read('tsconfig.json'),
      read('vite.config.ts'),
      read('README.md'),
      read('_gitignore'),
      read('public/waica.params.json'),
    ])
  const controls = {
    ...templateObject(controlsText, 'src/controls.json'),
    bindings: archetype.bindings,
  }
  const game = {
    ...templateObject(gameText, 'src/game.json'),
    archetype: archetype.id,
  }
  const scene = start === 'demo' ? archetype.scene : archetype.blankScene
  const files: Record<string, string | Uint8Array> = {
    'package.json': pkgTpl
      .replaceAll('__PROJECT_NAME__', name)
      .replaceAll('__WAICA_VERSION__', version)
      .replaceAll('__ARCHETYPE_PACKAGE__', archetypePackage),
    'index.html': indexHtml,
    'tsconfig.json': tsconfig,
    'vite.config.ts': vite,
    'README.md': readme,
    '.gitignore': gitignore,
    'src/main.ts': mainTs
      .replaceAll('__ARCHETYPE_PACKAGE__', archetypePackage)
      .replaceAll('__MUSIC_URI__', musicOverrideLiteral(start, archetype))
      .replaceAll('__SAVE_NAMESPACE__', JSON.stringify(name)),
    'src/controls.json': JSON.stringify(controls, null, 2) + '\n',
    'src/stats.json': statsJson,
    'src/game.json': JSON.stringify(game, null, 2) + '\n',
    'src/scenes/main.scene.json': projectJson(scene, archetype),
    'public/waica.params.json': params,
  }
  // start:blank never emits the archetype's extra demo scenes (CA-13).
  if (start === 'demo') {
    for (const [sceneName, extra] of Object.entries(archetype.extraScenes ?? {})) {
      files[`src/scenes/${sceneName}.scene.json`] = projectJson(extra, archetype)
    }
  }
  return files
}

async function validateTarget(target: string): Promise<{ exists: boolean; name: string }> {
  assertAbsoluteProjectPath(target)
  const name = path.basename(path.normalize(target))
  if (!/^[a-z0-9][a-z0-9-_.]*$/.test(name)) {
    throw new Error(
      `Project name "${name}" is invalid; it must match /^[a-z0-9][a-z0-9-_.]*$/.`,
    )
  }
  const parent = path.dirname(target)
  let parentInfo
  try {
    parentInfo = await stat(parent)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`Project parent directory does not exist: ${parent}`)
    }
    throw error
  }
  if (!parentInfo.isDirectory()) throw new Error(`Project parent is not a directory: ${parent}`)

  try {
    const targetInfo = await stat(target)
    if (!targetInfo.isDirectory()) throw new Error(`Project target is a file: ${target}`)
    const found = (await readdir(target)).sort()
    if (found.length) {
      throw new Error(`Project target is not empty; found: ${found.join(', ')}`)
    }
    return { exists: true, name }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { exists: false, name }
    throw error
  }
}

/**
 * The archetype's prefab, UI and art files a project starts with: all of them
 * for a demo, and for a blank start only what its blank scene uses — nothing
 * for an empty one, the playable Knight's for the third-person (issue #181
 * CA-29). Mirrors packages/editor/src/project/template.ts.
 */
async function archetypeFiles(
  archetype: ArchetypeManifest,
  start: ProjectStart,
  packageRoot: string,
): Promise<Record<string, string | Uint8Array>> {
  const needs = start === 'demo' ? null : sceneArchetypeNeeds(archetype, archetype.blankScene)
  const files: Record<string, string | Uint8Array> = {}
  for (const [ref, prefab] of Object.entries(archetype.prefabs)) {
    if (!needs || needs.prefabs.includes(ref)) files[`src/${ref}.${prefab.type}.json`] = projectJson(prefab, archetype)
  }
  for (const [name, html] of Object.entries(archetype.registry.ui ?? {})) {
    if (!needs || needs.ui.includes(name)) files[`src/ui/${name}.html`] = html
  }
  for (const art of archetype.art) {
    if (needs && !needs.art.includes(art.file)) continue
    files[`src/art/${art.file}`] = await readFile(path.join(packageRoot, 'assets', art.file))
  }
  return files
}

/** Creates one project without installing dependencies or overwriting files. */
/** A bundled template JSON file; a non-object means the bundled template is broken. */
function templateObject(text: string, file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text)
  if (!isJsonObject(parsed)) throw new Error(`the bundled template's ${file} is not a JSON object`)
  return parsed
}

export async function createProject(
  projectPath: string,
  start: ProjectStart = 'demo',
  archetypeId: string = DEFAULT_ARCHETYPE_ID,
): Promise<CreateProjectResult> {
  if (start !== 'demo' && start !== 'blank') throw new Error('start must be "demo" or "blank"')
  const known = knownArchetype(archetypeId)
  if (!known) {
    throw new Error(
      `Unknown archetype "${archetypeId}"; available: ${knownArchetypeIds().join(', ')}.`,
    )
  }
  const target = await validateTarget(projectPath)
  const resolver = new PackageResolver()
  const [engine, behaviors, archetypePackage] = await Promise.all([
    resolver.load('@waica/engine'),
    resolver.load('@waica/behaviors'),
    resolver.load<{ ARCHETYPE: ArchetypeManifest }>(known.packageName, './manifest'),
  ])
  const archetype = archetypePackage.module.ARCHETYPE
  const files = await chassisFiles(
    await templateRoot(),
    target.name,
    start,
    engine.provenance.version,
    archetype,
    known.packageName,
  )
  Object.assign(files, await archetypeFiles(archetype, start, archetypePackage.packageRoot))

  if (!target.exists) await mkdir(projectPath)
  for (const [relative, contents] of Object.entries(files)) {
    const destination = path.join(projectPath, relative)
    await mkdir(path.dirname(destination), { recursive: true })
    await writeFile(destination, contents)
  }

  const provenance = provenanceRows([engine, behaviors, archetypePackage])
  return {
    projectPath,
    name: target.name,
    start,
    createdFiles: Object.keys(files).sort(),
    nextSteps: `cd ${target.name}\nnpm install\nnpm run dev`,
    provenance,
    warnings: mixedSourceWarnings(provenance),
  }
}
