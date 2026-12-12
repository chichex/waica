import { archetypeManifestProblems, type ArchetypeManifest, type BrowserArchetypeManifest } from '@waica/engine'
import { readPackageFile, type ProjectFS } from '../fs/project-fs'
import { isJsonObject, readJsonObject } from '../json-object'
import { importSpecifiers } from './play-code'

/**
 * A third-party archetype in the editor (ADR 0051): the package a Project
 * names in src/game.json, read from the Project's own install (the picked
 * folder's node_modules, the Served Folder's package endpoint, or memory),
 * never from the network. Its `./manifest` entry runs as browser modules
 * whose @waica and three imports reach the editor's own instances, so its
 * component classes and roles are the ones the editor and Play use; its art
 * becomes object URLs.
 */

/** The bare specifiers an archetype package's modules may import; anything else they import must be their own file. */
export const PACKAGE_MODULE_SPECIFIERS = ['@waica/engine', '@waica/behaviors', 'three', 'three/webgpu', 'three/tsl'] as const

export type PackageModuleSpecifier = (typeof PACKAGE_MODULE_SPECIFIERS)[number]

const ALLOWED_BARE: ReadonlySet<string> = new Set(PACKAGE_MODULE_SPECIFIERS)

/** How the package's code and art reach the page (play-runner.ts in the editor, data URLs in tests). */
export interface PackageModuleRunner {
  /** A module URL for `js`, its own relative imports pointed at `imports` and its allowed bare ones at the editor's instances. */
  createModule(js: string, imports: Record<string, string>): string
  /** Imports a module URL and returns its namespace. */
  execute(url: string): Promise<Record<string, unknown>>
  /** A URL the page can load the bytes of an art file from. */
  assetUrl(bytes: Uint8Array<ArrayBuffer>, type: string): string
}

/** What the person is asked to trust before a package's code runs. */
export interface TrustRequest {
  /** Which Project, as the editor knows it (a Served Folder's path, otherwise its storage mode and name). */
  project: string
  packageName: string
  version: string
}

export interface PackageArchetypeDeps {
  runner: PackageModuleRunner
  /** True when the person trusts the package to run; false leaves it unrun and the Project unopened. */
  trust: (request: TrustRequest) => boolean
  /** Archetype ids waica ships: a package may not take one. */
  builtInIds: readonly string[]
}

/** The package.json facts the loader needs. */
interface PackageInfo {
  version: string
  /** The `./manifest` export's file, relative to the package root. */
  entry: string
}

const decoder = new TextDecoder()

/** The file a package.json `exports` entry names for the browser: a path, or the browser, import or default condition. */
function exportTarget(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (!isJsonObject(value)) return null
  for (const condition of ['browser', 'import', 'default']) {
    const target = exportTarget(value[condition])
    if (target !== null) return target
  }
  return null
}

function notInstalled(packageName: string): Error {
  return new Error(
    `${packageName} is not installed in this project (node_modules/${packageName}/package.json is missing). ` +
      'Install it in the project folder (npm install); waica never downloads an archetype.',
  )
}

/** The package's version and `./manifest` file, from its package.json text. */
function packageInfoOf(packageName: string, text: string): PackageInfo {
  const json = readJsonObject(text)
  if (json === null) throw new Error(`${packageName}'s package.json is not a JSON object`)
  const target = isJsonObject(json.exports) ? exportTarget(json.exports['./manifest']) : null
  const entry = target?.startsWith('./') ? normalize(target.slice(2)) : null
  if (!entry) throw new Error(`${packageName} exports no "./manifest" entry: an archetype package exports its asset-free manifest there`)
  return { version: typeof json.version === 'string' ? json.version : '(no version)', entry }
}

async function readPackageInfo(fs: ProjectFS, packageName: string): Promise<PackageInfo> {
  const bytes = await readPackageFile(fs, packageName, 'package.json')
  if (bytes === null) throw notInstalled(packageName)
  return packageInfoOf(packageName, decoder.decode(bytes))
}

/** `path` with `.` and `..` segments folded, or null when it climbs out of the package. */
function normalize(path: string): string | null {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/')
}

/** The package file a relative specifier of `importer` names, or null when it leaves the package. */
function resolveRelative(importer: string, specifier: string): string | null {
  return normalize(`${importer.slice(0, importer.lastIndexOf('/') + 1)}${specifier}`)
}

/** One package being loaded: its files read once, each module built after the modules it imports. */
class PackageGraph {
  private readonly urls = new Map<string, string>()
  private readonly building = new Set<string>()

  constructor(
    private readonly fs: ProjectFS,
    private readonly packageName: string,
    readonly runner: PackageModuleRunner,
  ) {}

  async read(path: string): Promise<Uint8Array<ArrayBuffer> | null> {
    return readPackageFile(this.fs, this.packageName, path)
  }

  /** The module URL of the package file at `path`, built after every module it imports statically. */
  async build(path: string): Promise<string> {
    const ready = this.urls.get(path)
    if (ready) return ready
    if (this.building.has(path)) throw new Error(`${this.packageName} has an import cycle through ${path}, which the editor cannot load`)
    this.building.add(path)
    try {
      const bytes = await this.read(path)
      if (bytes === null) throw new Error(`${this.packageName} has no file ${path}`)
      const js = decoder.decode(bytes)
      const url = this.runner.createModule(js, await this.imports(path, js))
      this.urls.set(path, url)
      return url
    } finally {
      this.building.delete(path)
    }
  }

  /** The URL of each relative module `path` imports; a bare import the editor cannot provide is an error. */
  private async imports(path: string, js: string): Promise<Record<string, string>> {
    const imports: Record<string, string> = {}
    for (const { specifier, dynamicOnly } of importSpecifiers(js)) {
      if (ALLOWED_BARE.has(specifier)) continue
      const target = specifier.startsWith('.') ? resolveRelative(path, specifier) : null
      const url = target === null ? null : await this.moduleUrl(target, dynamicOnly)
      if (url !== null) {
        imports[specifier] = url
      } else if (!dynamicOnly) {
        throw new Error(
          `${this.packageName}/${path} imports "${specifier}": an archetype's manifest entry may import only its own files and ${PACKAGE_MODULE_SPECIFIERS.join(', ')}`,
        )
      }
    }
    return imports
  }

  /**
   * A relative import's module URL. One only import() reaches may sit in a
   * JSDoc type (`{import('./types.js').Options}`), so a file the package lacks
   * or one still being built is left alone, for the browser to report if it
   * ever runs, as with project code: null.
   */
  private async moduleUrl(path: string, dynamicOnly: boolean): Promise<string | null> {
    if (dynamicOnly && (this.building.has(path) || (await this.read(path)) === null)) return null
    return this.build(path)
  }
}

/** What a file is served as, by its extension. */
const ASSET_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
}

/** An object URL per art file, by file; every missing file is a problem. */
async function artUrls(graph: PackageGraph, manifest: ArchetypeManifest, problems: string[]): Promise<Record<string, string>> {
  const urls: Record<string, string> = {}
  for (const art of manifest.art) {
    const bytes = await graph.read(`assets/${art.file}`)
    if (bytes === null) {
      problems.push(`assets/${art.file} is missing, though art lists it`)
      continue
    }
    const extension = art.file.slice(art.file.lastIndexOf('.') + 1).toLowerCase()
    urls[art.file] = graph.runner.assetUrl(bytes, ASSET_TYPES[extension] ?? 'application/octet-stream')
  }
  return urls
}

/** Why the loaded value cannot be the Project's archetype: the format's problems, a shipped id, or another id than src/game.json names. */
function manifestProblems(value: unknown, expectedId: string, builtInIds: readonly string[]): string[] {
  const problems = archetypeManifestProblems(value)
  const id = isJsonObject(value) ? value.id : undefined
  if (typeof id !== 'string') return problems
  if (builtInIds.includes(id)) problems.push(`id "${id}" is a shipped archetype's: a package waica does not ship needs an id of its own`)
  if (id !== expectedId) problems.push(`id is "${id}", but src/game.json names the archetype "${expectedId}"`)
  return problems
}

function invalid(packageName: string, version: string, problems: readonly string[]): Error {
  return new Error(`${packageName} ${version} is not a valid archetype package:\n- ${problems.join('\n- ')}`)
}

/** Loaded packages, by Project and version: a package's classes register once, however often its Project opens. */
const loaded = new Map<string, Promise<BrowserArchetypeManifest>>()

/** The Project as the trust prompt and the cache know it. */
function projectKey(fs: ProjectFS): string {
  return fs.diskPath ?? `${fs.kind}:${fs.name}`
}

/** One package to load: which, its package.json facts, and the id src/game.json expects of it. */
interface PackageLoad extends PackageInfo {
  packageName: string
  archetypeId: string
}

async function loadManifest(fs: ProjectFS, { packageName, archetypeId, entry, version }: PackageLoad, deps: PackageArchetypeDeps): Promise<BrowserArchetypeManifest> {
  const graph = new PackageGraph(fs, packageName, deps.runner)
  const namespace = await deps.runner.execute(await graph.build(entry))
  const manifest: unknown = namespace.ARCHETYPE
  const problems = manifestProblems(manifest, archetypeId, deps.builtInIds)
  if (problems.length > 0) throw invalid(packageName, version, problems)
  const valid = manifest as ArchetypeManifest
  const urls = await artUrls(graph, valid, problems)
  if (problems.length > 0) throw invalid(packageName, version, problems)
  const urlByUri = new Map(valid.art.map((art) => [art.uri, urls[art.file]]))
  return {
    ...valid,
    registry: { ...valid.registry, resolveAsset: (uri: string) => urlByUri.get(uri) ?? uri },
    artUrls: urls,
  }
}

/**
 * The archetype `archetypeId` from the package `packageName` installed in the
 * Project `fs` opened: asked to be trusted first, then loaded, held to the
 * manifest format (ADR 0051), and kept for the rest of the editor session.
 * Rejects with a message naming every problem; an untrusted package never runs.
 */
export async function loadPackageArchetype(
  fs: ProjectFS,
  request: { packageName: string; archetypeId: string },
  deps: PackageArchetypeDeps,
): Promise<BrowserArchetypeManifest> {
  const { packageName, archetypeId } = request
  const info = await readPackageInfo(fs, packageName)
  const { version } = info
  const key = `${projectKey(fs)}|${packageName}@${version}`
  const cached = loaded.get(key)
  if (cached) return cached
  if (!deps.trust({ project: projectKey(fs), packageName, version })) {
    throw new Error(`${packageName} ${version} was not trusted, so its code did not run and the project did not open.`)
  }
  const load = loadManifest(fs, { ...info, packageName, archetypeId }, deps)
  loaded.set(key, load)
  load.catch(() => loaded.delete(key))
  return load
}
