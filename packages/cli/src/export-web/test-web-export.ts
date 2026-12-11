// Test support for the web export, excluded from builds: a fake `vite build`
// that writes a given tree, a fake install, and a log that keeps its lines.
import type { PackageManager } from '../export/project-install.js'
import { writeTree } from '../export/test-project.js'
import type { WebExportDeps } from './export.js'

/** What a template Project's `vite build --base ./` writes, in miniature. */
export const BUILD_TREE: Readonly<Record<string, string>> = {
  'index.html': '<!doctype html><script type="module" src="./assets/index-abc.js"></script><canvas id="game"></canvas>',
  'waica.params.json': '{}',
  'assets/index-abc.js': 'await game.loadParams(`./waica.params.json`)',
  'assets/rapier-def.js': 'export {}',
}

/** Fake boundaries: a build that writes `tree` into its output folder, an install and a log that record what they were asked. */
export function fakeWebDeps(tree: Readonly<Record<string, string>> = BUILD_TREE, overrides: Partial<WebExportDeps> = {}) {
  const lines: { info: string[]; warn: string[] } = { info: [], warn: [] }
  const builds: { project: string; outDir: string; base: string }[] = []
  const installs: { dir: string; manager: PackageManager }[] = []
  const deps: WebExportDeps = {
    installDependencies: (dir, manager) => {
      installs.push({ dir, manager })
      return Promise.resolve()
    },
    build: async (project, outDir, base) => {
      builds.push({ project, outDir, base })
      await writeTree(outDir, tree)
    },
    log: { info: (line) => lines.info.push(line), warn: (line) => lines.warn.push(line) },
    ...overrides,
  }
  return { deps, lines, builds, installs }
}
