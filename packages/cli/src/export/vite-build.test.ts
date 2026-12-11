// The Project's own `vite build`, spawned for real against a stand-in vite
// binary that records its arguments: the export, not vite.config.ts, says
// where the build's URLs point (review of #215 for `/`, ADR 0039 for `./`).
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanupTemp, tempDir, writeTree } from './test-project.js'
import { viteBuild } from './vite-build.js'

afterEach(cleanupTemp)

/** A Project whose node_modules/vite/bin/vite.js writes its argv to argv.json, then exits with `code`. */
async function recordingProject(code = 0): Promise<{ project: string; argvFile: string }> {
  const project = await tempDir()
  const argvFile = path.join(project, 'argv.json')
  await writeTree(project, {
    'node_modules/vite/bin/vite.js': `require('node:fs').writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify(process.argv.slice(2)))\nprocess.exit(${code})\n`,
  })
  return { project, argvFile }
}

describe('viteBuild', () => {
  it.each(['/', './'] as const)('builds into the given folder with --base %s, whatever vite.config.ts says', async (base) => {
    const { project, argvFile } = await recordingProject()
    await viteBuild(project, path.join(project, 'out'), base)
    const argv: unknown = JSON.parse(await readFile(argvFile, 'utf8'))
    expect(argv).toEqual(['build', '--outDir', path.join(project, 'out'), '--emptyOutDir', '--base', base])
  })

  it('names the Project and the exit code when the build fails', async () => {
    const { project } = await recordingProject(2)
    await expect(viteBuild(project, path.join(project, 'out'), './')).rejects.toThrow(`vite build failed in ${project} (exit 2)`)
  })

  it('asks for an install when the Project has no vite', async () => {
    const project = await tempDir()
    await expect(viteBuild(project, path.join(project, 'out'), './')).rejects.toThrow(`run npm install in ${project} first (vite is missing)`)
  })
})
