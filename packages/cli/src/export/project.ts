import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

/** A Project an export can build: its directory, package.json identity and parsed game.json. */
export interface ExportProject {
  dir: string
  /** package.json `name`, unscoped; 'game' when it has none. */
  packageName: string
  /** package.json `version`; '0.0.0' when it has none. */
  version: string
  game: unknown
}

async function readJsonFile(file: string): Promise<unknown> {
  const raw = await readFile(file, 'utf8')
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed
  } catch (error) {
    throw new Error(`${file} is not valid JSON`, { cause: error })
  }
}

function stringField(value: unknown, field: string): string | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate: unknown = Reflect.get(value, field)
  return typeof candidate === 'string' && candidate.trim() !== '' ? candidate.trim() : null
}

/**
 * The preflight (issue #200 CA-7): a directory with no src/game.json is not a
 * Project and stops the export before anything is built. Whether its
 * node_modules exist is the export's call (`ensureInstalled`), not this reader's.
 */
export async function readExportProject(directory: string): Promise<ExportProject> {
  const dir = path.resolve(directory)
  const gameFile = path.join(dir, 'src', 'game.json')
  if (!existsSync(gameFile)) throw new Error(`not a waica project: ${dir}`)
  const pkgFile = path.join(dir, 'package.json')
  const pkg = existsSync(pkgFile) ? await readJsonFile(pkgFile) : {}
  const name = stringField(pkg, 'name')
  return {
    dir,
    packageName: name ? name.slice(name.lastIndexOf('/') + 1) : 'game',
    version: stringField(pkg, 'version') ?? '0.0.0',
    game: await readJsonFile(gameFile),
  }
}

/** A name as a file name: no path separators or characters Windows refuses. */
export function fileSafeName(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|]/g, '-').trim()
  return safe === '' ? 'game' : safe
}
