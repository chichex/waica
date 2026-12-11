import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

/**
 * Where a build's own URLs point: `/` for the desktop shell, which serves
 * dist/ at the root of app://game/ (ADR 0032), and `./` for the web export,
 * whose host serves it from a folder it picks (itch.io's CDN, ADR 0039).
 */
export type BuildBase = '/' | './'

/**
 * Runs the Project's own `vite build` (its node_modules, its vite.config.ts)
 * into `outDir`, outside the Project (H-20). Its output goes to the console.
 * `--base` overrides a `base` the Project set for its own hosting (a GitHub
 * Pages subpath): the export knows where its build is served, the Project does not.
 */
export async function viteBuild(project: string, outDir: string, base: BuildBase): Promise<void> {
  const vite = path.join(project, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!existsSync(vite)) throw new Error(`run npm install in ${project} first (vite is missing)`)
  const child = spawn(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--base', base], {
    cwd: project,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', resolve)
  })
  if (code !== 0) throw new Error(`vite build failed in ${project} (exit ${String(code)})`)
}
