import type { ArchetypeManifest } from '@waica/engine'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_ARCHETYPE_ID, KNOWN_ARCHETYPES, knownArchetype } from './known-archetypes.js'
import {
  PackageResolver,
  PackageUnavailableError,
  type LoadedPackage,
} from './package-resolver.js'
import { WaicaToolError } from './project-path.js'
import {
  declaredArchetypePackage,
  invalidArchetypeError,
  missingArchetypePackageError,
  thirdPartyArchetypeProblems,
} from './third-party-archetype.js'

export interface ResolvedArchetype {
  packageName: string
  loaded: LoadedPackage<{ ARCHETYPE: ArchetypeManifest }>
  manifest: ArchetypeManifest
}

async function dependencyNames(projectPath: string, warnings: string[]): Promise<string[]> {
  const file = path.join(projectPath, 'package.json')
  let source: string
  try {
    source = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new Error(`Cannot read project dependencies from ${file}: ${(error as Error).message}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(source) as unknown
  } catch (error) {
    warnings.push(
      `Cannot parse project package.json; archetype dependency discovery was skipped: ${(error as Error).message}`,
    )
    return []
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
  const pkg = parsed as Record<string, unknown>
  const names = new Set<string>()
  for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const dependencies = pkg[section]
    if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) continue
    for (const name of Object.keys(dependencies)) {
      if (name.startsWith('@waica/archetype-')) names.add(name)
    }
  }
  return [...names].sort()
}

export async function activeArchetypeId(projectPath: string): Promise<string | null> {
  const relative = 'src/game.json'
  let source: string
  try {
    source = await readFile(path.join(projectPath, relative), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new Error(`Cannot read ${relative}: ${(error as Error).message}`, { cause: error })
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(source) as unknown
  } catch (error) {
    throw new Error(`Cannot parse ${relative}: ${(error as Error).message}`, { cause: error })
  }
  if (!parsed || typeof parsed !== 'object') return null
  const archetype = (parsed as { archetype?: unknown }).archetype
  return typeof archetype === 'string' && archetype ? archetype : null
}

/** One archetype package to load: its name, and whether the Project cannot do without it. */
interface Candidate {
  packageName: string
  required: boolean
  /**
   * The package src/game.json names as `archetypePackage` (so also required):
   * one waica does not ship, held to the manifest format (ADR 0051). An
   * `@waica/archetype-*` dependency is waica's own scope, read as before.
   */
  thirdParty: boolean
}

/**
 * The archetype packages to load: the `@waica/archetype-*` dependencies, the
 * third-party package src/game.json names, and every shipped archetype.
 */
async function candidates(
  projectPath: string,
  warnings: string[],
  requiredIds: readonly string[],
): Promise<Candidate[]> {
  const packages = new Set(await dependencyNames(projectPath, warnings))
  // Every known archetype ships with the server, so all of them are
  // force-attempted — a project can describe or scaffold any of them.
  for (const known of KNOWN_ARCHETYPES) packages.add(known.packageName)
  const declared = await declaredArchetypePackage(projectPath)
  if (declared !== null) packages.add(declared)
  return [...packages].sort().map((packageName) => ({
    packageName,
    thirdParty: packageName === declared,
    required:
      packageName === declared ||
      packageName === knownArchetype(DEFAULT_ARCHETYPE_ID)?.packageName ||
      requiredIds.includes(packageName.slice('@waica/archetype-'.length)),
  }))
}

/** What loading a candidate needs besides the candidate. */
interface Discovery {
  projectPath: string
  resolver: PackageResolver
  /** The id src/game.json names, which the package it names must have. */
  expectedId: string | null
}

/**
 * Loads one candidate's manifest. A third-party one must be of the manifest
 * format and must not take a shipped id; one the Project needs but has not
 * installed is an error that says to install it.
 */
async function loadCandidate(candidate: Candidate, { projectPath, resolver, expectedId }: Discovery): Promise<ResolvedArchetype> {
  const { packageName, thirdParty } = candidate
  const loaded = await resolver.load<{ ARCHETYPE: ArchetypeManifest }>(packageName, './manifest').catch((error: unknown) => {
    throw error instanceof PackageUnavailableError && thirdParty ? missingArchetypePackageError(projectPath, packageName) : error
  })
  const manifest = loaded.module.ARCHETYPE
  if (thirdParty) {
    const problems = thirdPartyArchetypeProblems(manifest, expectedId)
    if (problems.length > 0) throw invalidArchetypeError(projectPath, packageName, problems)
  } else if (!manifest || typeof manifest.id !== 'string') {
    throw new Error(`${packageName}/manifest does not export ARCHETYPE with a string id`)
  }
  return { packageName, loaded, manifest }
}

/** The warning for a candidate that was skipped. */
function skipped(packageName: string, error: unknown): string {
  if (error instanceof PackageUnavailableError) return `Declared archetype package ${packageName} is not installed; it was skipped.`
  return `Declared archetype package ${packageName} could not be loaded and was skipped: ${error instanceof Error ? error.message : String(error)}`
}

export async function discoverArchetypes(
  projectPath: string,
  resolver = new PackageResolver(projectPath),
  warnings: string[] = [],
  requiredIds: readonly string[] = [],
): Promise<ResolvedArchetype[]> {
  const discovery = { projectPath, resolver, expectedId: await activeArchetypeId(projectPath).catch(() => null) }
  const resolved: ResolvedArchetype[] = []
  for (const candidate of await candidates(projectPath, warnings, requiredIds)) {
    try {
      resolved.push(await loadCandidate(candidate, discovery))
    } catch (error) {
      // A shipped package that is not installed is skipped even when required: pickArchetype then
      // names what is missing. A third-party one already became archetype-package-missing, thrown here.
      if (candidate.required && !(error instanceof PackageUnavailableError)) throw error
      warnings.push(skipped(candidate.packageName, error))
    }
  }
  return resolved
}

export function pickArchetype(
  available: readonly ResolvedArchetype[],
  id: string | null,
  projectPath: string,
): ResolvedArchetype {
  const selected = id ? available.find((entry) => entry.manifest.id === id) : undefined
  if (selected) return selected
  const ids = available.map((entry) => entry.manifest.id).sort()
  throw new WaicaToolError({
    code: 'unknown-archetype',
    message: id
      ? `Unknown archetype "${id}". Available ids: ${ids.join(', ')}.`
      : `The active archetype is unknown because src/game.json is missing or does not declare one. Available ids: ${ids.join(', ')}.`,
    projectPath,
    available: ids,
  })
}
