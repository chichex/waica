import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ensureInstalled, installDependencies, type InstallDeps } from '../export/project-install.js'
import { fileSafeName, readExportProject } from '../export/project.js'
import { viteBuild, type BuildBase } from '../export/vite-build.js'
import { zipFolderContents } from '../export/zip.js'
import type { WebExportArgs } from './args.js'
import { itchLimitWarnings, listWebBuild, rootUrlWarnings } from './build-checks.js'

/** The web export's boundaries: the Project's install and build, and the console. Tests pass fakes. */
export interface WebExportDeps extends InstallDeps {
  build(project: string, outDir: string, base: BuildBase): Promise<void>
  log: { info(line: string): void; warn(line: string): void }
}

const REAL_DEPS: WebExportDeps = {
  installDependencies,
  build: viteBuild,
  log: { info: (line) => console.log(line), warn: (line) => console.warn(line) },
}

type Move = readonly [from: string, to: string]

function oneLine(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The previous export could not be put back after a failed swap; it was left in the scratch folder. */
class StrandedExportError extends Error {}

/** Undoes the renames already done, newest first; when one fails, the previous export stays where it was moved aside. */
async function undoMoves(done: readonly Move[], aside: string, cause: unknown): Promise<void> {
  try {
    for (const [from, to] of [...done].reverse()) await rename(to, from)
  } catch (error) {
    throw new StrandedExportError(`could not replace the previous export (${oneLine(cause)}), nor put it back (${oneLine(error)}): it is in ${aside}`, {
      cause: error,
    })
  }
}

/**
 * Puts the new folder and zip in the place of the previous ones by renames
 * only, all inside the output's folder: the previous ones move aside into the
 * scratch first, and come back if any later rename fails, as one does on
 * Windows (EBUSY) while a server or an antivirus holds a file of the old export.
 */
async function swapInto(scratch: string, built: string, target: string): Promise<void> {
  const aside = path.join(scratch, 'previous')
  await mkdir(aside)
  const moves: Move[] = [
    [target, path.join(aside, 'folder')],
    [`${target}.zip`, path.join(aside, 'folder.zip')],
    [built, target],
    [`${built}.zip`, `${target}.zip`],
  ]
  const done: Move[] = []
  try {
    for (const [from, to] of moves) {
      if (!existsSync(from)) continue
      await rename(from, to)
      done.push([from, to])
    }
  } catch (error) {
    await undoMoves(done, aside, error)
    throw new Error(`could not replace ${target} and its .zip, so the previous export stays as it was: ${oneLine(error)}`, { cause: error })
  }
}

/**
 * Copies the build into a scratch folder beside the output, zips its contents
 * there, then swaps them for `<target>/` and `<target>.zip`: a failure at any
 * step leaves the previous export as it was. The scratch folder goes, unless
 * the previous export is stranded in it.
 */
async function writeExport(distDir: string, target: string): Promise<void> {
  const scratch = await mkdtemp(path.join(path.dirname(target), '.waica-web-'))
  let stranded = false
  try {
    const built = path.join(scratch, path.basename(target))
    await cp(distDir, built, { recursive: true })
    await zipFolderContents(built, `${built}.zip`)
    await swapInto(scratch, built, target)
  } catch (error) {
    stranded = error instanceof StrandedExportError
    throw error
  } finally {
    if (!stranded) await rm(scratch, { recursive: true, force: true })
  }
}

/**
 * Builds the Project in `args.dir` for the web (ADR 0039): its own `vite
 * build` with relative URLs, so the game runs from whatever folder its host
 * serves it from, written as `<out>/<name>-web/` and `<name>-web.zip`, whose
 * index.html sits at the zip's root, the shape itch.io takes for an HTML game.
 */
export async function exportWeb(args: WebExportArgs, deps: WebExportDeps = REAL_DEPS): Promise<void> {
  const project = await readExportProject(args.dir)
  const target = path.join(path.resolve(args.out ?? path.join(project.dir, 'export')), `${fileSafeName(project.packageName)}-web`)
  await ensureInstalled(project.dir, args.install, deps)
  const work = await mkdtemp(path.join(os.tmpdir(), 'waica-export-web-'))
  try {
    const distDir = path.join(work, 'dist')
    await deps.build(project.dir, distDir, './')
    const files = await listWebBuild(distDir)
    for (const warning of [...itchLimitWarnings(files), ...(await rootUrlWarnings(distDir, files))]) deps.log.warn(`  ! ${warning}`)
    await mkdir(path.dirname(target), { recursive: true })
    await writeExport(distDir, target)
    deps.log.info(`  ✔ web: ${target} (+ .zip, index.html at its root, ${files.length} files)`)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
