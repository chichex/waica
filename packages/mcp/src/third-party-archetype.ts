import { archetypeManifestProblems, isArchetypePackageName } from '@waica/engine'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { isJsonObject } from './component-metadata.js'
import { isBuiltInArchetypePackage, knownArchetype } from './known-archetypes.js'
import { WaicaToolError } from './project-path.js'
import type { ValidationFinding } from './validation-context.js'

/**
 * Archetypes from packages waica does not ship (ADR 0051): a Project names
 * one in src/game.json as `archetypePackage`, beside the `archetype` id it
 * already records, and declares it in package.json. Nothing here installs a
 * package: the Project's own install does, and the MCP reads what it put in
 * node_modules (ADR 0001).
 */

/** The dependency sections a Project may declare its archetype package in. */
const DEPENDENCY_SECTIONS = ['dependencies', 'devDependencies'] as const

async function readJsonObject(file: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    return isJsonObject(parsed) ? parsed : null
  } catch {
    // Missing or broken: validate_project reports the file itself.
    return null
  }
}

/** The package src/game.json names as `archetypePackage`, when it is a package name waica does not ship; null otherwise. */
export function thirdPartyPackageOf(game: unknown): string | null {
  const named = isJsonObject(game) ? game.archetypePackage : undefined
  if (typeof named !== 'string' || !isArchetypePackageName(named) || isBuiltInArchetypePackage(named)) return null
  return named
}

/** The third-party archetype package the Project's src/game.json names; null when it names none or the file cannot be read. */
export async function declaredArchetypePackage(projectPath: string): Promise<string | null> {
  return thirdPartyPackageOf(await readJsonObject(path.join(projectPath, 'src/game.json')))
}

/** True when the parsed package.json declares `packageName` as a dependency or a dev dependency. */
export function declaresDependency(packageJson: unknown, packageName: string): boolean {
  if (!isJsonObject(packageJson)) return false
  return DEPENDENCY_SECTIONS.some((section) => {
    const dependencies = packageJson[section]
    return isJsonObject(dependencies) && Object.hasOwn(dependencies, packageName)
  })
}

/**
 * Why a manifest loaded from a third-party package cannot be the archetype
 * `expectedId` names: the format's problems (`archetypeManifestProblems`),
 * an id a shipped archetype already has, or an id other than the expected one.
 */
export function thirdPartyArchetypeProblems(manifest: unknown, expectedId: string | null): string[] {
  const problems = archetypeManifestProblems(manifest)
  const id = isJsonObject(manifest) ? manifest.id : undefined
  if (typeof id !== 'string') return problems
  if (knownArchetype(id)) problems.push(`id "${id}" is a shipped archetype's: a package waica does not ship needs an id of its own`)
  if (expectedId !== null && id !== expectedId) problems.push(`id is "${id}", but src/game.json names the archetype "${expectedId}"`)
  return problems
}

/** The error for a package whose manifest cannot be used: every problem, one per line. */
export function invalidArchetypeError(projectPath: string, packageName: string, problems: readonly string[]): WaicaToolError {
  return new WaicaToolError({
    code: 'invalid-archetype',
    message: `${packageName} is not a valid archetype package:\n- ${problems.join('\n- ')}`,
    projectPath,
  })
}

/** The error for a named archetype package the Project has not installed: the MCP never installs it. */
export function missingArchetypePackageError(projectPath: string, packageName: string): WaicaToolError {
  return new WaicaToolError({
    code: 'archetype-package-missing',
    message:
      `${packageName} is not installed in this Project. Declare it in package.json and install it ` +
      `(npm install ${packageName}); waica never downloads an archetype for you.`,
    projectPath,
  })
}

/**
 * The finding for a third-party archetype package src/game.json names but
 * package.json does not declare: it runs only while some earlier install
 * left it in node_modules, and a fresh install drops it.
 */
export function archetypePackageFindings(game: unknown, packageJson: unknown): ValidationFinding[] {
  const packageName = thirdPartyPackageOf(game)
  if (packageName === null || declaresDependency(packageJson, packageName)) return []
  return [
    {
      severity: 'error',
      code: 'archetype-package-undeclared',
      message: `src/game.json names the archetype package ${packageName}, but package.json does not declare it: add it to dependencies, or a fresh install loses the archetype.`,
      file: 'package.json',
      ref: packageName,
    },
  ]
}
