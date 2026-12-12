import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { ProjectPathError, projectPathSegments } from './project-folder.js'

/**
 * The one installed package the editor may read from a Served Folder's
 * node_modules (ADR 0051): the archetype package the Project's src/game.json
 * names as `archetypePackage` and its package.json declares. Read-only, and
 * only that package's own files: the general file API still refuses every
 * path through node_modules (ADR 0048), and so does this one inside the
 * package, so another package it depends on is never served.
 */

/** An npm package name, scoped or not, in the lowercase form npm publishes. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as unknown
  } catch {
    return null
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined
}

/** True when the parsed package.json lists `name` in dependencies or devDependencies. */
function declares(packageJson: unknown, name: string): boolean {
  return ['dependencies', 'devDependencies'].some((section) => {
    const dependencies = field(packageJson, section)
    return typeof dependencies === 'object' && dependencies !== null && Object.hasOwn(dependencies, name)
  })
}

/** Refuses (403) unless `name` is the archetype package the Project at `root` names and declares. */
async function checkNamed(root: string, name: string): Promise<void> {
  const named = field(await readJson(path.join(root, 'src', 'game.json')), 'archetypePackage')
  if (named !== name) {
    throw new ProjectPathError(`${name} is not the archetype package this project's src/game.json names`, 403)
  }
  if (!declares(await readJson(path.join(root, 'package.json')), name)) {
    throw new ProjectPathError(`${name} is not declared in this project's package.json`, 403)
  }
}

async function realOrNull(target: string): Promise<string | null> {
  try {
    return await realpath(target)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw error
  }
}

/**
 * The bytes of `filePath` in the archetype package `name` installed in the
 * Project at `root` (a real path), or null when the package or the file is
 * absent. The package may be a link (pnpm, `npm link`, a `file:` dependency):
 * its real location, which must hold a package.json naming it, bounds what is
 * read, so a link inside it never leads out.
 */
export async function readProjectPackageFile(root: string, name: string | null, filePath: string | null): Promise<Buffer | null> {
  if (name === null || !PACKAGE_NAME.test(name) || name.length > 214) throw new ProjectPathError('the request names no package', 400)
  if (filePath === null) throw new ProjectPathError('the request names no path', 400)
  const segments = projectPathSegments(filePath)
  await checkNamed(root, name)
  const packageRoot = await realOrNull(path.join(root, 'node_modules', ...name.split('/')))
  if (packageRoot === null) return null
  // The link may lead anywhere: only a folder whose package.json names the package is served from.
  if (field(await readJson(path.join(packageRoot, 'package.json')), 'name') !== name) {
    throw new ProjectPathError(`node_modules/${name} is not the package ${name}: its package.json does not name it`, 403)
  }
  const real = await realOrNull(path.join(packageRoot, ...segments))
  if (real === null) return null
  if (!real.startsWith(packageRoot + path.sep)) throw new ProjectPathError(`"${filePath}" leads outside ${name}`, 403)
  if (!(await stat(real)).isFile()) return null
  return readFile(real)
}
