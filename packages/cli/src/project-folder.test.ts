import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ProjectFolder, ProjectPathError, projectPathSegments, REFUSED_SEGMENTS, UNLISTED_DIRS, UNLISTED_ROOT_DIRS } from './project-folder.js'

/** Unix permissions hold only off Windows and for a user other than root. */
const ownsPermissions = process.platform !== 'win32' && process.getuid?.() !== 0

describe('projectPathSegments', () => {
  it('splits a relative project path', () => {
    expect(projectPathSegments('src/scenes/main.scene.json')).toEqual(['src', 'scenes', 'main.scene.json'])
    expect(projectPathSegments('.gitignore')).toEqual(['.gitignore'])
  })

  it.each([
    ['a parent segment', '../secret.txt'],
    ['a parent segment in the middle', 'src/../../secret.txt'],
    ['an absolute path', '/etc/passwd'],
    ['a dot segment', './src/x.json'],
    ['an empty segment', 'src//x.json'],
    ['a trailing slash', 'src/'],
    ['a backslash', '..\\secret.txt'],
    ['a Windows drive', 'C:/Windows/win.ini'],
    ['a NUL', 'src/x.json\0.png'],
    ['nothing', ''],
    ['the git folder', '.git/hooks/pre-commit'],
    ['node_modules', 'node_modules/@waica/engine/package.json'],
    ['a nested node_modules', 'src/node_modules/x.js'],
    ['the git folder in capitals, as macOS and Windows read it', '.GIT/hooks/pre-commit'],
    ['the git folder with a trailing dot, which Windows drops', '.git./hooks/pre-commit'],
    ['a parent segment with a trailing space, which Windows drops', '.. /secret.txt'],
    ['a file name ending in a dot', 'src/scene.'],
    ['the git folder by its NTFS short name', 'GIT~1/hooks/pre-commit'],
    ['node_modules by its NTFS short name', 'NODE_M~1/x.js'],
    ['the git folder with a code point HFS+ ignores', '.g\u200cit/hooks/pre-commit'],
  ])('refuses %s (400)', (_what, projectPath) => {
    let caught: unknown
    try {
      projectPathSegments(projectPath)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(ProjectPathError)
    expect((caught as ProjectPathError).status).toBe(400)
  })
})

let parent: string
let root: string
let outside: string
let folder: ProjectFolder

beforeEach(async () => {
  parent = await mkdtemp(path.join(os.tmpdir(), 'waica-served-'))
  root = path.join(parent, 'my-game')
  outside = path.join(parent, 'outside')
  await mkdir(path.join(root, 'src/scenes'), { recursive: true })
  await mkdir(outside)
  await writeFile(path.join(root, 'src/scenes/main.scene.json'), '{"entities":[]}\n')
  await writeFile(path.join(outside, 'secret.txt'), 'secret')
  folder = await ProjectFolder.open(root)
})

afterEach(async () => {
  await rm(parent, { recursive: true, force: true })
})

describe('ProjectFolder.open', () => {
  it('opens an existing folder by its real path and names it after it', async () => {
    const link = path.join(parent, 'link-to-game')
    await symlink(root, link, 'dir')
    expect((await ProjectFolder.open(link)).root).toBe(folder.root)
    expect(folder.name).toBe('my-game')
  })

  it('refuses a missing folder and a file', async () => {
    await expect(ProjectFolder.open(path.join(parent, 'nope'))).rejects.toThrow(/no folder at .*nope — create it first/)
    await expect(ProjectFolder.open(path.join(outside, 'secret.txt'))).rejects.toThrow(/is a file, not a folder/)
  })
})

describe('ProjectFolder files', () => {
  it('reads, writes (creating folders) and deletes files', async () => {
    expect((await folder.read('src/scenes/main.scene.json'))?.toString()).toBe('{"entities":[]}\n')
    expect(await folder.read('src/missing.json')).toBeNull()
    expect(await folder.read('src/scenes')).toBeNull()

    await folder.write('src/art/new/dog.png', new Uint8Array([137, 80, 78, 71]))
    expect([...(await readFile(path.join(root, 'src/art/new/dog.png')))]).toEqual([137, 80, 78, 71])
    await folder.write('src/scenes/main.scene.json', new TextEncoder().encode('{}\n'))
    expect(await readFile(path.join(root, 'src/scenes/main.scene.json'), 'utf8')).toBe('{}\n')
    // The temporary file a write goes through never stays behind.
    expect((await readdir(path.join(root, 'src/scenes'))).filter((name) => name.includes('waica-tmp'))).toEqual([])

    expect(await folder.remove('src/art/new/dog.png')).toBe(true)
    expect(existsSync(path.join(root, 'src/art/new/dog.png'))).toBe(false)
    expect(await folder.remove('src/art/new/dog.png')).toBe(false)
    expect(await folder.remove('src/nowhere/dog.png')).toBe(false)
  })

  it('refuses to write over or delete a folder', async () => {
    await expect(folder.write('src/scenes', new Uint8Array())).rejects.toMatchObject({ status: 400 })
    await expect(folder.remove('src/scenes')).rejects.toMatchObject({ status: 400 })
  })

  it('reads and writes through a symbolic link that stays inside', async () => {
    await symlink(path.join(root, 'src/scenes'), path.join(root, 'src/alias'), 'dir')
    expect((await folder.read('src/alias/main.scene.json'))?.toString()).toBe('{"entities":[]}\n')
    await folder.write('src/alias/other.scene.json', new TextEncoder().encode('{}'))
    expect(await readFile(path.join(root, 'src/scenes/other.scene.json'), 'utf8')).toBe('{}')
  })
})

describe('ProjectFolder: symbolic links that lead outside', () => {
  beforeEach(async () => {
    await symlink(outside, path.join(root, 'src/linked-dir'), 'dir')
    await symlink(path.join(outside, 'secret.txt'), path.join(root, 'src/linked-file.txt'), 'file')
  })

  it('never reads through them (403)', async () => {
    await expect(folder.read('src/linked-dir/secret.txt')).rejects.toMatchObject({ status: 403 })
    await expect(folder.read('src/linked-file.txt')).rejects.toMatchObject({ status: 403 })
  })

  it('never writes through them (403), and leaves the outside untouched', async () => {
    const byte = new Uint8Array([1])
    await expect(folder.write('src/linked-dir/planted.txt', byte)).rejects.toMatchObject({ status: 403 })
    await expect(folder.write('src/linked-dir/deep/planted.txt', byte)).rejects.toMatchObject({ status: 403 })
    await expect(folder.write('src/linked-file.txt', byte)).rejects.toMatchObject({ status: 403 })
    expect(await readdir(outside)).toEqual(['secret.txt'])
    expect(await readFile(path.join(outside, 'secret.txt'), 'utf8')).toBe('secret')
  })

  it('never deletes through them (403), but may delete a link itself', async () => {
    await expect(folder.remove('src/linked-dir/secret.txt')).rejects.toMatchObject({ status: 403 })
    expect(await folder.remove('src/linked-file.txt')).toBe(true)
    expect(await readFile(path.join(outside, 'secret.txt'), 'utf8')).toBe('secret')
  })

  it('leaves them out of the tree', async () => {
    const src = (await folder.tree()).find((node) => node.name === 'src')
    expect(src?.children?.map((node) => node.name)).toEqual(['scenes'])
  })
})

describe('ProjectFolder.tree', () => {
  it('lists directories first, sorted, without .git or node_modules', async () => {
    await mkdir(path.join(root, '.git'))
    await writeFile(path.join(root, '.git/config'), '')
    await mkdir(path.join(root, 'node_modules/three'), { recursive: true })
    await writeFile(path.join(root, 'package.json'), '{}')
    await writeFile(path.join(root, 'README.md'), '')

    const scenes = { name: 'scenes', path: 'src/scenes', kind: 'dir', children: [{ name: 'main.scene.json', path: 'src/scenes/main.scene.json', kind: 'file' }] }
    expect(await folder.tree()).toEqual([
      { name: 'src', path: 'src', kind: 'dir', children: [scenes] },
      { name: 'package.json', path: 'package.json', kind: 'file' },
      { name: 'README.md', path: 'README.md', kind: 'file' },
    ])
  })
})

describe('ProjectFolder writes, as git sees them (review of PR #326)', () => {
  it.skipIf(process.platform === 'win32')('keep the mode of the file they replace', async () => {
    await writeFile(path.join(root, 'run.sh'), 'echo 1\n', { mode: 0o755 })
    await chmod(path.join(root, 'run.sh'), 0o755)
    await folder.write('run.sh', new TextEncoder().encode('echo 2\n'))
    expect((await stat(path.join(root, 'run.sh'))).mode & 0o777).toBe(0o755)
  })

  it('write a file whose name is as long as the disk allows', async () => {
    const name = `${'x'.repeat(251)}.png`
    await folder.write(`src/${name}`, new Uint8Array([1, 2]))
    expect([...(await readFile(path.join(root, 'src', name)))]).toEqual([1, 2])
  })
})

describe('ProjectFolder.tree lists only what the editor shows and the API reaches (review of PR #326)', () => {
  it('leaves out the folders the editor leaves out', async () => {
    for (const dir of ['dist', '.vite', 'export', 'src/dist', 'src/export']) {
      await mkdir(path.join(root, dir), { recursive: true })
      await writeFile(path.join(root, dir, 'x.js'), '')
    }
    const names = (await folder.tree()).map((node) => node.name)
    expect(names).toEqual(['src'])
    const src = (await folder.tree())[0]
    expect(src?.children?.map((node) => node.name)).toEqual(['export', 'scenes'])
  })

  it.skipIf(process.platform === 'win32')('leaves out entries no request could name', async () => {
    await writeFile(path.join(root, 'notes.'), '')
    await writeFile(path.join(root, 'a:b.txt'), '')
    await mkdir(path.join(root, 'trail '))
    await writeFile(path.join(root, 'trail /inner.txt'), '')
    expect((await folder.tree()).map((node) => node.name)).toEqual(['src'])
  })

  it.skipIf(!ownsPermissions)('skips a folder it cannot read instead of failing', async () => {
    await mkdir(path.join(root, 'locked'))
    await chmod(path.join(root, 'locked'), 0o000)
    try {
      expect((await folder.tree()).map((node) => node.name)).toEqual(['src'])
    } finally {
      await chmod(path.join(root, 'locked'), 0o755)
    }
  })

  it("leaves out the same folders as the editor's own tree", async () => {
    const source = await readFile(new URL('../../editor/src/fs/project-fs.ts', import.meta.url), 'utf8')
    const members = (constant: string): string[] => {
      const list = new RegExp(`const ${constant} = new Set\\(\\[([^\\]]*)\\]\\)`).exec(source)?.[1] ?? ''
      return [...list.matchAll(/'([^']*)'/g)].map((match) => match[1] ?? '').sort()
    }
    expect(members('EXCLUDED_DIRS')).toEqual([...REFUSED_SEGMENTS, ...UNLISTED_DIRS].sort())
    expect(members('EXCLUDED_ROOT_DIRS')).toEqual([...UNLISTED_ROOT_DIRS].sort())
  })
})
