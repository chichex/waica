// `waica export web` (issue #306, ADR 0039) against fake boundaries: the
// Project's own build, run with relative URLs outside the Project, written as
// a folder and a zip whose index.html sits at its root.
import { existsSync } from 'node:fs'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runExportCommand } from '../export/command.js'
import { cleanupTemp, makeProject, tempDir, writeTree, zipEntries } from '../export/test-project.js'
import { runCli } from '../run-cli.js'
import { parseWebExportArgs } from './args.js'
import { exportWeb } from './export.js'
import { BUILD_TREE, fakeWebDeps } from './test-web-export.js'

afterEach(cleanupTemp)

/** Runs `waica export web …` as the binary does, capturing stderr and the exit code. */
async function exportCli(argv: string[], deps: ReturnType<typeof fakeWebDeps>['deps']) {
  const lines: string[] = []
  const exit: { exitCode?: number } = {}
  await runCli(() => runExportCommand(['web', ...argv], { web: deps }), {
    stderr: { write: (text: string) => lines.push(text) },
    process: exit,
  })
  return { lines, exitCode: exit.exitCode }
}

async function zipNames(zip: string): Promise<string[]> {
  return zipEntries(await readFile(zip)).map(({ name }) => name)
}

describe('waica export web: preflight', () => {
  it('refuses a directory without src/game.json before building anything', async () => {
    const dir = await tempDir()
    const fake = fakeWebDeps()
    const { lines, exitCode } = await exportCli([dir], fake.deps)
    expect(exitCode).toBe(1)
    expect(lines).toEqual([`waica: export web: not a waica project: ${dir}\n`])
    expect(fake.builds).toEqual([])
  })

  it('installs a Project without node_modules first, and refuses to under --no-install', async () => {
    const dir = await makeProject({}, { 'pnpm-lock.yaml': '' })
    await rm(path.join(dir, 'node_modules'), { recursive: true })
    const refused = await exportCli([dir, '--no-install'], fakeWebDeps().deps)
    expect(refused.lines).toEqual([`waica: export web: run pnpm install in ${dir} first (or drop --no-install)\n`])
    const fake = fakeWebDeps()
    await exportWeb(parseWebExportArgs([dir]), fake.deps)
    expect(fake.installs).toEqual([{ dir, manager: 'pnpm' }])
    expect(fake.lines.info[0]).toBe('installing dependencies (pnpm install)…')
  })
})

describe('waica export web: the build', () => {
  it("runs the Project's own build with relative URLs, into a temporary folder it removes", async () => {
    const dir = await makeProject()
    const fake = fakeWebDeps()
    await exportWeb(parseWebExportArgs([dir]), fake.deps)
    const [build] = fake.builds
    expect(build?.project).toBe(dir)
    expect(build?.base).toBe('./')
    expect(build?.outDir.startsWith(os.tmpdir())).toBe(true)
    expect(build?.outDir.startsWith(dir)).toBe(false)
    expect(existsSync(build?.outDir ?? '')).toBe(false)
  })

  it('writes export/<name>-web/ byte for byte as the build, and a zip of it with index.html at the root', async () => {
    const dir = await makeProject()
    const fake = fakeWebDeps()
    await exportWeb(parseWebExportArgs([dir]), fake.deps)
    const folder = path.join(dir, 'export', 'hero-quest-web')
    for (const [file, contents] of Object.entries(BUILD_TREE)) {
      expect(await readFile(path.join(folder, file), 'utf8')).toBe(contents)
    }
    expect((await readdir(folder, { recursive: true })).sort()).toEqual(['assets', ...Object.keys(BUILD_TREE)].sort())
    expect((await zipNames(`${folder}.zip`)).sort()).toEqual(['assets/', ...Object.keys(BUILD_TREE)].sort())
    expect(fake.lines.info).toEqual([`  ✔ web: ${folder} (+ .zip, index.html at its root, 4 files)`])
    expect(fake.lines.warn).toEqual([])
  })
})

describe('waica export web: where the output goes', () => {
  it('names the output after the unscoped package name, and writes it under --out', async () => {
    const dir = await makeProject({}, { 'package.json': JSON.stringify({ name: '@studio/hero: quest' }) })
    const out = await tempDir()
    await exportWeb(parseWebExportArgs([dir, '--out', out]), fakeWebDeps().deps)
    expect((await readdir(out)).sort()).toEqual(['hero- quest-web', 'hero- quest-web.zip'])
    expect(existsSync(path.join(dir, 'export'))).toBe(false)
  })

  it('replaces the previous export, folder and zip alike', async () => {
    const dir = await makeProject()
    const folder = path.join(dir, 'export', 'hero-quest-web')
    await writeTree(folder, { 'stale.js': 'old' })
    await writeFile(`${folder}.zip`, 'old zip')
    await exportWeb(parseWebExportArgs([dir]), fakeWebDeps().deps)
    expect(existsSync(path.join(folder, 'stale.js'))).toBe(false)
    expect(await zipNames(`${folder}.zip`)).not.toContain('stale.js')
    expect(await readdir(path.join(dir, 'export'))).toEqual(['hero-quest-web', 'hero-quest-web.zip'])
  })
})

describe('waica export web: a build a host cannot serve', () => {
  it('stops when the build has no index.html at its root, leaving the previous export as it was', async () => {
    const dir = await makeProject()
    const folder = path.join(dir, 'export', 'hero-quest-web')
    await writeTree(folder, { 'index.html': 'previous' })
    const { lines, exitCode } = await exportCli([dir], fakeWebDeps({ 'game/index.html': '<!doctype html>' }).deps)
    expect(exitCode).toBe(1)
    expect(lines).toEqual([
      "waica: export web: the Project's vite build wrote no index.html at the root of its output, which a web host opens first\n",
    ])
    expect(await readFile(path.join(folder, 'index.html'), 'utf8')).toBe('previous')
  })

  it("warns, and still exports, when the game loads '/waica.params.json' from the root of the site", async () => {
    const dir = await makeProject()
    const fake = fakeWebDeps({ ...BUILD_TREE, 'assets/index-abc.js': 'await n.loadParams(`/waica.params.json`)' })
    await exportWeb(parseWebExportArgs([dir]), fake.deps)
    expect(fake.lines.warn).toHaveLength(1)
    expect(fake.lines.warn[0]).toMatch(/^ {2}! assets\/index-abc\.js loads '\/waica\.params\.json' from the root of the site/)
    expect(existsSync(path.join(dir, 'export', 'hero-quest-web.zip'))).toBe(true)
  })
})
