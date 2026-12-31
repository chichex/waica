import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import type * as FileSystem from 'node:fs/promises'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { projectArtFiles, projectFiles } from '../../editor/src/project/template.js'
import { createProject } from './create-project.js'
import { cleanup, readJson, tempDir, writeTree } from './test-helpers.js'

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

// Binary art the archetypes ship (images and, since CA-11, sounds): never
// safe to read as utf8 text, and always compared byte-for-byte instead.
const BINARY_ART_RE = /\.(?:png|ogg)$/i

async function filesBelow(root: string, at = root): Promise<string[]> {
  const entries = await readdir(at, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const target = path.join(at, entry.name)
      return entry.isDirectory() ? filesBelow(root, target) : [path.relative(root, target)]
    }),
  )
  return nested.flat().sort()
}

async function textTree(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const relative of await filesBelow(root)) {
    if (BINARY_ART_RE.test(relative)) continue
    out[relative] = await readFile(path.join(root, relative), 'utf8')
  }
  return out
}

// Byte-for-byte, but through a digest. `toEqual` on a Buffer deep-compares it
// element by element, so the isometric demo's ~1 MB music bed turned this into
// seconds of structural comparison and timed the whole test out on CI while
// passing locally. A sha256 keeps the same guarantee at memcmp speed.
async function artDigest(file: string): Promise<string> {
  return createHash('sha256').update(await readFile(file)).digest('hex')
}

// The editor and the server derive the @waica range from the same file, so the
// expectation reads it too rather than pinning a number every release invalidates.
async function expectedEditorFiles(
  name: string,
  start: 'demo' | 'blank',
  archetypeId = 'platformer',
): Promise<Record<string, string>> {
  const { version } = await readJson<{ version: string }>(
    path.resolve(import.meta.dirname, '../../engine/package.json'),
  )
  const expected = projectFiles(name, start, archetypeId)
  const pkg = JSON.parse(expected['package.json'] ?? '{}') as {
    dependencies: Record<string, string>
  }
  for (const dependency of Object.keys(pkg.dependencies)) pkg.dependencies[dependency] = `^${version}`
  expected['package.json'] = JSON.stringify(pkg, null, 2) + '\n'
  return expected
}

describe('the option that draws between two Simulation Steps (issue #469)', () => {
  it.each([
    { archetype: 'third-person', start: 'demo', isOn: true },
    { archetype: 'third-person', start: 'blank', isOn: true },
    { archetype: 'platformer', start: 'demo', isOn: false },
  ] as const)('is on: $isOn, in a $archetype $start project, as in the editor’s', async ({ archetype, start, isOn }) => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'smooth-game')

    await createProject(target, start, archetype)

    const main = await readFile(path.join(target, 'src/main.ts'), 'utf8')
    expect(main.includes('\n    interpolate: true,\n')).toBe(isOn)
    expect(main).not.toContain('__INTERPOLATE__')
    expect(main).toBe(projectFiles('smooth-game', start, archetype)['src/main.ts'])
  })
})

/** The file system, with the template's main.ts in CRLF line ends. */
async function withWindowsTemplate(importOriginal: <T>() => Promise<T>): Promise<object> {
  const actual = await importOriginal<typeof FileSystem>()
  const readAsWindows = async (file: string, encoding: 'utf8'): Promise<string> => {
    const contents = await actual.readFile(file, encoding)
    return file.endsWith(path.join('template', 'src/main.ts')) ? contents.replaceAll(/\r?\n/g, '\r\n') : contents
  }
  return { ...actual, readFile: readAsWindows }
}

it('turns that option on in a third-person project alone when the template has CRLF line ends, as a Windows checkout may', async () => {
  vi.resetModules()
  vi.doMock('node:fs/promises', withWindowsTemplate)
  try {
    const windows = await import('./create-project.js')
    const parent = await tempDir()
    roots.push(parent)
    const mainOf = async (archetype: string): Promise<string> => {
      const target = path.join(parent, archetype)
      await windows.createProject(target, 'blank', archetype)
      return readFile(path.join(target, 'src/main.ts'), 'utf8')
    }

    const thirdPerson = await mainOf('third-person')
    expect(thirdPerson).toContain('\n    interpolate: true,\n    bindings: controls.bindings,\r\n')
    expect(thirdPerson).not.toContain('__INTERPOLATE__')
    expect(await mainOf('platformer')).toContain(' : undefined,\r\n    bindings: controls.bindings,\r\n')
  } finally {
    vi.doUnmock('node:fs/promises')
  }
})

describe('createProject', () => {
  it.each(['demo', 'blank'] as const)(
    'creates an isometric %s project byte-for-byte like the editor',
    async (start) => {
      const parent = await tempDir()
      roots.push(parent)
      const target = path.join(parent, `isometric-${start}`)

      await createProject(target, start, 'isometric')

      expect(await textTree(target)).toEqual(
        await expectedEditorFiles(`isometric-${start}`, start, 'isometric'),
      )
      const artPaths = (await filesBelow(target)).filter((file) => BINARY_ART_RE.test(file))
      expect(artPaths).toEqual(Object.keys(projectArtFiles(start, 'isometric')).sort())
      for (const relative of artPaths) {
        const source = path.resolve(
          import.meta.dirname,
          '../../archetype-isometric/assets',
          path.basename(relative),
        )
        expect(await artDigest(path.join(target, relative)), relative).toEqual(
          await artDigest(source),
        )
      }
    },
  )

  // ARCHETYPE.music ('waica:iso-town-theme') never goes through the
  // projectJson uri rewrite scene/prefab sound props already get, even
  // though a demo start copies the music file into src/art/ too — leaving
  // that local copy inert and a replacement of it silently ignored.
  it("demo start rewrites the isometric music uri to the project's own src/art/ copy", async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'isometric-demo-music')

    await createProject(target, 'demo', 'isometric')

    const main = await readFile(path.join(target, 'src/main.ts'), 'utf8')
    expect(main).toContain("'src/art/waica-iso-town-theme.ogg'")
    expect(main).not.toContain("'waica:iso-town-theme'")
  })

  it('generates a main.ts that awaits game.ready() before its first frame (ADR 0025)', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'ready-first')

    await createProject(target, 'demo', 'platformer')

    const main = await readFile(path.join(target, 'src/main.ts'), 'utf8')
    const ready = main.indexOf('await game.ready()')
    expect(ready).toBeGreaterThan(-1)
    expect(main.indexOf('game.start()')).toBeGreaterThan(ready)
  })

  it('names the saves after the project and boots from its autosave (issue #300)', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'hero-quest')

    await createProject(target, 'demo', 'third-person')

    const main = await readFile(path.join(target, 'src/main.ts'), 'utf8')
    expect(main).toContain('saves: { namespace: "hero-quest", version: 1 },')
    expect(main).toContain("if (!(await game.saves.load())) game.loadSceneByName('main')")
    expect(main).not.toContain('__SAVE_NAMESPACE__')
  })

  it('blank start leaves the isometric music uri alone (no art is copied)', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'isometric-blank-music')

    await createProject(target, 'blank', 'isometric')

    const main = await readFile(path.join(target, 'src/main.ts'), 'utf8')
    expect(main).not.toContain('src/art/waica-iso-town-theme.ogg')
  })

  it('creates a topdown demo byte-for-byte like the editor and copies its art', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'agent-game')

    await createProject(target, 'demo', 'topdown')

    expect(await textTree(target)).toEqual(await expectedEditorFiles('agent-game', 'demo', 'topdown'))
    const artPaths = (await filesBelow(target)).filter((file) => BINARY_ART_RE.test(file))
    expect(artPaths).toEqual(Object.keys(projectArtFiles('demo', 'topdown')).sort())
    for (const relative of artPaths) {
      const source = path.resolve(
        import.meta.dirname,
        '../../archetype-topdown/assets',
        path.basename(relative),
      )
      expect(await artDigest(path.join(target, relative)), relative).toEqual(
        await artDigest(source),
      )
    }
  })

  it('creates the demo byte-for-byte like the editor and copies manifest art', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'agent-game')

    const result = await createProject(target)
    const enginePackage = await readJson<{ version: string }>(
      path.resolve(import.meta.dirname, '../../engine/package.json'),
    )

    expect(await textTree(target)).toEqual(await expectedEditorFiles('agent-game', 'demo'))
    const artPaths = (await filesBelow(target)).filter((file) => BINARY_ART_RE.test(file))
    expect(artPaths).toEqual(Object.keys(projectArtFiles()).sort())
    for (const relative of artPaths) {
      const source = path.resolve(
        import.meta.dirname,
        '../../archetype-platformer/assets',
        path.basename(relative),
      )
      expect(await artDigest(path.join(target, relative)), relative).toEqual(
        await artDigest(source),
      )
    }

    for (const relative of (await filesBelow(target)).filter((file) => file.endsWith('.json'))) {
      const text = await readFile(path.join(target, relative), 'utf8')
      for (const match of text.matchAll(/src\/art\/[A-Za-z0-9._-]+/g)) {
        expect((await stat(path.join(target, match[0]))).isFile()).toBe(true)
      }
    }
    expect(result).toMatchObject({
      projectPath: target,
      name: 'agent-game',
      start: 'demo',
      provenance: [
        { package: '@waica/engine', version: enginePackage.version, source: 'bundled' },
        { package: '@waica/behaviors', source: 'bundled' },
        { package: '@waica/archetype-platformer', source: 'bundled' },
      ],
    })
    expect(result.nextSteps).toContain('cd agent-game')
    expect(result.nextSteps).toContain('npm install')
    expect(result.nextSteps).toContain('npm run dev')
  })

  it.each([
    ['platformer', { left: 'Gamepad:LeftStickLeft', right: 'Gamepad:DPadRight', jump: 'Gamepad:A' }],
    ['topdown', { up: 'Gamepad:LeftStickUp', down: 'Gamepad:DPadDown', interact: 'Gamepad:A' }],
    ['isometric', { left: 'Gamepad:DPadLeft', interact: 'Gamepad:A', attack: 'Gamepad:X' }],
  ] as const)('binds the %s pad defaults in a new src/controls.json (issue #75 CA-14)', async (archetype, expected) => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, `pad-${archetype}`)

    await createProject(target, 'blank', archetype)

    const controls = await readJson<{ bindings: Record<string, string[]> }>(
      path.join(target, 'src/controls.json'),
    )
    for (const [action, code] of Object.entries(expected)) {
      expect(controls.bindings[action], action).toContain(code)
    }
    expect(controls.bindings.attack?.includes('Gamepad:X') ?? false).toBe(archetype === 'isometric')
  })

  it('creates only the exact 12-file chassis for a blank start', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'blank-game')

    await createProject(target, 'blank')

    expect(await filesBelow(target)).toEqual(Object.keys(projectFiles('blank-game', 'blank')).sort())
    expect(await textTree(target)).toEqual(await expectedEditorFiles('blank-game', 'blank'))
  })

  it('accepts an existing empty directory', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'empty-game')
    await mkdir(target)
    await createProject(target, 'blank')
    expect(await filesBelow(target)).toHaveLength(12)
  })

  it('rejects an unknown archetype id and writes nothing', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'banana-game')
    await expect(createProject(target, 'demo', 'banana')).rejects.toThrow(
      'Unknown archetype "banana"',
    )
    await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('creates the same demo project when the archetype is passed explicitly', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'explicit-game')
    await createProject(target, 'blank', 'platformer')
    expect(await textTree(target)).toEqual(await expectedEditorFiles('explicit-game', 'blank'))
  })

  it('rejects an invalid basename before creating anything', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'Bad Game')
    await expect(createProject(target)).rejects.toThrow(/^[\s\S]*name.*\^?\[a-z0-9\]/i)
    await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects a missing parent and names it without recursively creating it', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const missingParent = path.join(parent, 'missing')
    const target = path.join(missingParent, 'game')
    await expect(createProject(target)).rejects.toThrow(missingParent)
    await expect(stat(missingParent)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects a file target', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'game')
    await writeFile(target, 'keep me')
    await expect(createProject(target)).rejects.toThrow(/file/i)
    expect(await readFile(target, 'utf8')).toBe('keep me')
  })

  it('lists a non-empty target and writes nothing', async () => {
    const parent = await tempDir()
    roots.push(parent)
    const target = path.join(parent, 'occupied-game')
    await mkdir(target)
    await writeTree(target, { 'keep.txt': 'keep', 'also.txt': 'also' })
    await expect(createProject(target)).rejects.toThrow(/also\.txt.*keep\.txt|keep\.txt.*also\.txt/)
    expect(await filesBelow(target)).toEqual(['also.txt', 'keep.txt'])
  })
})
