import { afterEach, describe, expect, it } from 'vitest'
import { cleanupTemp, tempDir, writeTree } from '../export/test-project.js'
import { ITCH_LIMITS, itchLimitWarnings, listWebBuild, rootUrlWarnings, type BuiltFile } from './build-checks.js'

afterEach(cleanupTemp)

describe('listWebBuild', () => {
  it("lists every file with its size, '/'-separated and sorted", async () => {
    const dir = await tempDir()
    await writeTree(dir, { 'index.html': '<html>', 'assets/b.js': 'bb', 'assets/a.png': 'a' })
    expect(await listWebBuild(dir)).toEqual([
      { path: 'assets/a.png', bytes: 1 },
      { path: 'assets/b.js', bytes: 2 },
      { path: 'index.html', bytes: 6 },
    ])
  })

  it('refuses a build with no index.html at its root', async () => {
    const dir = await tempDir()
    await writeTree(dir, { 'nested/index.html': '<html>' })
    await expect(listWebBuild(dir)).rejects.toThrow(/wrote no index\.html at the root of its output/)
  })
})

describe("itchLimitWarnings: itch.io's limits on an HTML game's zip", () => {
  const limits = { files: 2, totalBytes: 100, fileBytes: 60, pathLength: 12 }

  it('says nothing about a build at the limits', () => {
    const files: BuiltFile[] = [
      { path: 'index.html', bytes: 40 },
      { path: 'assets/a.js', bytes: 60 },
    ]
    expect(itchLimitWarnings(files, limits)).toEqual([])
  })

  it('names each limit the build goes over', () => {
    const files: BuiltFile[] = [
      { path: 'index.html', bytes: 10 },
      { path: 'assets/big.js', bytes: 61 },
      { path: 'a.js', bytes: 30 },
    ]
    expect(itchLimitWarnings(files, limits)).toEqual([
      "the build holds 3 files; itch.io takes at most 2 in an HTML game's zip",
      'the build is 0.0 MB; itch.io takes at most 0.0 MB once extracted',
      'assets/big.js is 0.0 MB; itch.io takes at most 0.0 MB per file',
      'assets/big.js is 13 characters long; itch.io takes at most 12 per path',
    ])
  })

  it("holds itch.io's documented numbers, in decimal megabytes", () => {
    expect(ITCH_LIMITS).toEqual({ files: 1000, totalBytes: 500_000_000, fileBytes: 200_000_000, pathLength: 240 })
    expect(itchLimitWarnings([{ path: 'index.html', bytes: 200_000_001 }])).toEqual([
      'index.html is 200.0 MB; itch.io takes at most 200.0 MB per file',
    ])
  })
})

describe("rootUrlWarnings: '/waica.params.json' from the root of the site", () => {
  it.each(['`/waica.params.json`', "'/waica.params.json'", '"/waica.params.json"'])('finds %s in a built script', async (literal) => {
    const dir = await tempDir()
    await writeTree(dir, { 'index.html': '<html>', 'assets/index.js': `n.loadParams(${literal})` })
    const warnings = await rootUrlWarnings(dir, await listWebBuild(dir))
    expect(warnings).toEqual([
      "assets/index.js loads '/waica.params.json' from the root of the site, so on a host that serves the game from a folder, " +
        'as itch.io does, it starts without its params: in src/main.ts, load `${import.meta.env.BASE_URL}waica.params.json` instead',
    ])
  })

  it('says nothing of a relative params URL, another root URL, or a file that is not a script or a page', async () => {
    const dir = await tempDir()
    await writeTree(dir, {
      'index.html': '<html>',
      'assets/index.js': 'n.loadParams(`./waica.params.json`); fetch("/api/waica.params.json")',
      'notes.json': '{"params": "/waica.params.json"}',
    })
    expect(await rootUrlWarnings(dir, await listWebBuild(dir))).toEqual([])
  })

})

describe("rootUrlWarnings: public/'s files asked for from the root of the site", () => {
  it("finds any file of the build asked for from the root of the site, as a game asks for public/'s files", async () => {
    const dir = await tempDir()
    await writeTree(dir, {
      'index.html': '<html>',
      'levels/1.json': '{}',
      'music.ogg': 'ogg',
      'assets/index.js': 'fetch("/levels/1.json"); new Audio(`/music.ogg`); fetch("/levels/1.json")',
    })
    expect(await rootUrlWarnings(dir, await listWebBuild(dir))).toEqual([
      "assets/index.js asks for '/levels/1.json' from the root of the site, so on a host that serves the game from a folder, " +
        'as itch.io does, that request fails: ask for `${import.meta.env.BASE_URL}levels/1.json` instead',
      "assets/index.js asks for '/music.ogg' from the root of the site, so on a host that serves the game from a folder, " +
        'as itch.io does, that request fails: ask for `${import.meta.env.BASE_URL}music.ogg` instead',
    ])
  })

  it('says nothing of a root URL that names no file of the build, or of a protocol-relative one', async () => {
    const dir = await tempDir()
    await writeTree(dir, {
      'index.html': '<html>',
      'music.ogg': 'ogg',
      'assets/index.js': 'fetch("/api/scores"); load("//cdn.example.com/music.ogg"); go("/")',
    })
    expect(await rootUrlWarnings(dir, await listWebBuild(dir))).toEqual([])
  })

  it('finds one in a built page too', async () => {
    const dir = await tempDir()
    await writeTree(dir, { 'index.html': "<script>fetch('/waica.params.json')</script>" })
    const warnings = await rootUrlWarnings(dir, await listWebBuild(dir))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/^index\.html loads/)
  })
})
