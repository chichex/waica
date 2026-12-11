// Replacing a previous web export (issue #306, ADR 0039): a rename that fails
// while the new folder and zip take the old ones' place, as Windows does
// (EBUSY) when a server or an antivirus holds a file of the old export, must
// leave the previous export as it was. node:fs/promises is the real one here,
// but for the renames a test makes fail.
import { existsSync } from 'node:fs'
import type * as FsPromises from 'node:fs/promises'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanupTemp, makeProject, writeTree } from '../export/test-project.js'
import { parseWebExportArgs } from './args.js'
import { exportWeb } from './export.js'
import { fakeWebDeps } from './test-web-export.js'

/** Which renames fail, by their source and destination; null lets every rename through. */
const failing = vi.hoisted(() => ({ rename: null as ((from: string, to: string) => boolean) | null }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>()
  const rename: typeof actual.rename = async (from, to) => {
    if (failing.rename?.(String(from), String(to))) throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${String(from)}'`), { code: 'EBUSY' })
    return actual.rename(from, to)
  }
  return { ...actual, rename }
})

afterEach(async () => {
  failing.rename = null
  await cleanupTemp()
})

/** A Project with a previous export: a folder holding index.html and a zip, each saying "previous". */
async function withPreviousExport(): Promise<{ dir: string; folder: string }> {
  const dir = await makeProject()
  const folder = path.join(dir, 'export', 'hero-quest-web')
  await writeTree(folder, { 'index.html': 'previous' })
  await writeFile(`${folder}.zip`, 'previous zip')
  return { dir, folder }
}

/** The message the export failed with, or '' when it did not fail. */
async function failureOf(run: Promise<void>): Promise<string> {
  return run.then(
    () => '',
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )
}

async function expectPreviousExport(folder: string): Promise<void> {
  expect(await readdir(folder)).toEqual(['index.html'])
  expect(await readFile(path.join(folder, 'index.html'), 'utf8')).toBe('previous')
  expect(await readFile(`${folder}.zip`, 'utf8')).toBe('previous zip')
}

describe('waica export web: replacing the previous export', () => {
  it('puts the previous folder and zip back when the new zip cannot take its place', async () => {
    const { dir, folder } = await withPreviousExport()
    failing.rename = (from, to) => to === `${folder}.zip` && !from.includes('previous')
    const error = await failureOf(exportWeb(parseWebExportArgs([dir]), fakeWebDeps().deps))
    await expectPreviousExport(folder)
    expect(await readdir(path.join(dir, 'export'))).toEqual(['hero-quest-web', 'hero-quest-web.zip'])
    expect(error).toMatch(/^could not replace .*hero-quest-web and its \.zip, so the previous export stays as it was: EBUSY/)
  })

  it('changes nothing when the previous folder cannot be moved aside', async () => {
    const { dir, folder } = await withPreviousExport()
    failing.rename = (from) => from === folder
    const error = await failureOf(exportWeb(parseWebExportArgs([dir]), fakeWebDeps().deps))
    await expectPreviousExport(folder)
    expect(await readdir(path.join(dir, 'export'))).toEqual(['hero-quest-web', 'hero-quest-web.zip'])
    expect(error).toMatch(/the previous export stays as it was: EBUSY/)
  })

  it('keeps the scratch folder, and names it, when the previous export cannot be put back either', async () => {
    const { dir, folder } = await withPreviousExport()
    let broken = false
    failing.rename = (from, to) => {
      if (to === `${folder}.zip` && path.basename(from) === 'hero-quest-web.zip' && !from.includes('previous')) broken = true
      return broken
    }
    const error = await failureOf(exportWeb(parseWebExportArgs([dir]), fakeWebDeps().deps))
    const aside = /it is in (\S+)$/.exec(error)?.[1] ?? ''
    expect(aside.startsWith(path.join(dir, 'export', '.waica-web-'))).toBe(true)
    expect(existsSync(path.join(aside, 'folder', 'index.html'))).toBe(true)
  })
})
