import { isArchetypePackageName } from '@waica/engine'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { isJsonObject } from './component-metadata.js'
import { isBuiltInArchetypePackage } from './known-archetypes.js'
import { assertAbsoluteProjectPath, WaicaToolError } from './project-path.js'
import { declaresDependency } from './third-party-archetype.js'

/**
 * A Project created from an archetype package waica does not ship (ADR 0051)
 * starts in a folder where that package is already installed: the MCP never
 * downloads one, so the person installs it first (`npm install <package>`)
 * and `create_project` fills the folder around it.
 */

/** What may already sit in a folder a Project is created in from an installed package: the install and nothing else. */
const INSTALL_ENTRIES: ReadonlySet<string> = new Set([
  'package.json',
  'node_modules',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  '.npmrc',
  '.git',
])

/** The folder a Project is created in from an installed archetype package. */
export interface AdoptedFolder {
  /** The folder's name, which names the Project. */
  name: string
  /** Its package.json as it was, whose dependency specs the Project keeps. */
  packageJson: Record<string, unknown>
}

function invalidInput(projectPath: string, message: string): WaicaToolError {
  return new WaicaToolError({ code: 'invalid-input', message, projectPath })
}

function checkPackageName(projectPath: string, packageName: string): void {
  if (!isArchetypePackageName(packageName)) throw invalidInput(projectPath, `archetype_package "${packageName}" is not a package name.`)
  if (isBuiltInArchetypePackage(packageName)) {
    throw invalidInput(projectPath, `${packageName} ships with waica: pass its id as archetype instead of archetype_package.`)
  }
}

async function readPackageJson(projectPath: string): Promise<Record<string, unknown>> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(path.join(projectPath, 'package.json'), 'utf8'))
  } catch (error) {
    throw invalidInput(projectPath, `Cannot read ${path.join(projectPath, 'package.json')}: ${(error as Error).message}`)
  }
  if (!isJsonObject(parsed)) throw invalidInput(projectPath, 'package.json is not a JSON object.')
  return parsed
}

/**
 * The folder at `projectPath`, checked to hold the install of `packageName`
 * and nothing else: a package.json declaring it, its node_modules, lockfiles
 * and a .git. Anything else there would be overwritten or mixed in, so it is
 * refused, as `create_project` refuses a folder that is not empty.
 */
export async function adoptFolder(projectPath: string, packageName: string): Promise<AdoptedFolder> {
  assertAbsoluteProjectPath(projectPath)
  checkPackageName(projectPath, packageName)
  const info = await stat(projectPath).catch(() => null)
  if (!info?.isDirectory()) {
    throw invalidInput(projectPath, `With archetype_package, the Project's folder must already exist and hold the package's install: run npm install ${packageName} in it first.`)
  }
  const others = (await readdir(projectPath)).filter((entry) => !INSTALL_ENTRIES.has(entry)).sort()
  if (others.length > 0) throw invalidInput(projectPath, `Project target holds more than an install; found: ${others.join(', ')}`)
  const packageJson = await readPackageJson(projectPath)
  if (!declaresDependency(packageJson, packageName)) {
    throw invalidInput(projectPath, `package.json does not declare ${packageName}: run npm install ${packageName} in the folder first.`)
  }
  return { name: path.basename(path.normalize(projectPath)), packageJson }
}

/** The map `section` of a parsed package.json (a dependency map, or `scripts`), or an empty one. */
function dependencies(packageJson: Record<string, unknown>, section: string): Record<string, unknown> {
  const value = packageJson[section]
  return isJsonObject(value) ? value : {}
}

/**
 * The template's package.json text over the adopted folder's: what the
 * person installed (a registry range, a tarball, a `file:` path) wins over
 * the template's ranges, and a field the template does not set
 * (`packageManager`, `overrides`, `pnpm`, a script of their own) is kept.
 * Every field the template sets is the template's, so `type: module` and the
 * `dev` and `build` scripts are the ones a Project needs.
 */
export function adoptedPackageJson(templateText: string, adopted: AdoptedFolder): string {
  const template: unknown = JSON.parse(templateText)
  if (!isJsonObject(template)) throw new Error("the bundled template's package.json is not a JSON object")
  const merged: Record<string, unknown> = { ...template }
  for (const [field, value] of Object.entries(adopted.packageJson)) if (!Object.hasOwn(merged, field)) merged[field] = value
  const scripts = { ...dependencies(adopted.packageJson, 'scripts'), ...dependencies(template, 'scripts') }
  if (Object.keys(scripts).length > 0) merged.scripts = scripts
  for (const section of ['dependencies', 'devDependencies']) {
    const kept = { ...dependencies(template, section), ...dependencies(adopted.packageJson, section) }
    if (Object.keys(kept).length > 0) merged[section] = Object.fromEntries(Object.entries(kept).sort(([a], [b]) => a.localeCompare(b)))
  }
  return JSON.stringify(merged, null, 2) + '\n'
}
