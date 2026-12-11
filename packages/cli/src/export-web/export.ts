import { cp, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ensureInstalled, installDependencies, type InstallDeps } from '../export/project-install.js'
import { fileSafeName, readExportProject } from '../export/project.js'
import { viteBuild, type BuildBase } from '../export/vite-build.js'
import { zipFolderContents } from '../export/zip.js'
import type { WebExportArgs } from './args.js'
import { itchLimitWarnings, listWebBuild, rootParamsWarnings } from './build-checks.js'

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

/**
 * Copies the build into a scratch folder beside the output, zips its contents
 * there, then replaces `<target>/` and `<target>.zip` with them: a failure
 * before the swap leaves the previous export as it was.
 */
async function writeExport(distDir: string, target: string): Promise<void> {
  const scratch = await mkdtemp(path.join(path.dirname(target), '.waica-web-'))
  try {
    const folder = path.join(scratch, path.basename(target))
    await cp(distDir, folder, { recursive: true })
    await zipFolderContents(folder, `${folder}.zip`)
    await rm(target, { recursive: true, force: true })
    await rm(`${target}.zip`, { force: true })
    await rename(folder, target)
    await rename(`${folder}.zip`, `${target}.zip`)
  } finally {
    await rm(scratch, { recursive: true, force: true })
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
    for (const warning of [...itchLimitWarnings(files), ...(await rootParamsWarnings(distDir, files))]) deps.log.warn(`  ! ${warning}`)
    await mkdir(path.dirname(target), { recursive: true })
    await writeExport(distDir, target)
    deps.log.info(`  ✔ web: ${target} (+ .zip, index.html at its root, ${files.length} files)`)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
