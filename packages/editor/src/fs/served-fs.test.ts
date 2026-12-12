// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { findServedProject, parseServedProject, parseTree, ServedFS, SERVED_API, type Fetcher } from './served-fs'
import { fakeServedApi } from './test-served-api'
import { readPackageFile } from './project-fs'
import { observeWrites } from '../editor/glb-clips'

const SCENE = 'src/scenes/main.scene.json'

describe('ServedFS files', () => {
  it('reads, writes and deletes text and bytes through the API, every request carrying the editor header', async () => {
    const api = fakeServedApi({ [SCENE]: '{"entities":[]}\n' })
    const fs = new ServedFS(api.project, api.fetcher)

    expect(fs.kind).toBe('served')
    expect(fs.name).toBe('served-game')
    expect(fs.diskPath).toBe('/home/me/served-game')
    expect(await fs.readText(SCENE)).toBe('{"entities":[]}\n')
    expect(await fs.readText('src/missing.json')).toBeNull()
    expect(await fs.readFile('src/missing.png')).toBeNull()

    await fs.writeText('src/game.json', '{"archetype":"platformer"}\n')
    await fs.writeFile('src/art/dog.png', new Uint8Array([137, 80, 78, 71]))
    expect(api.text('src/game.json')).toBe('{"archetype":"platformer"}\n')
    expect([...(await fs.readFile('src/art/dog.png') ?? [])]).toEqual([137, 80, 78, 71])

    await fs.deleteFile('src/art/dog.png')
    expect(api.files.has('src/art/dog.png')).toBe(false)
    expect(api.requests.every((request) => request.header === '1')).toBe(true)
  })

  it('encodes the path into the query, so a space or a slash survives', async () => {
    const api = fakeServedApi({ 'src/art/my dog&co.png': new Uint8Array([1]) })
    const fs = new ServedFS(api.project, api.fetcher)

    expect(await fs.readFile('src/art/my dog&co.png')).toEqual(new Uint8Array([1]))
    expect(api.requests.at(-1)?.url).toBe(`${SERVED_API}/file?path=src%2Fart%2Fmy%20dog%26co.png`)
  })

})

describe('ServedFS package files (ADR 0051)', () => {
  it("reads an installed package's file through its own read-only route, and null for one it lacks", async () => {
    const api = fakeServedApi({ 'node_modules/@acme/arena/assets/gem.png': new Uint8Array([7]) })
    const fs = new ServedFS(api.project, api.fetcher)

    expect(await fs.readPackageFile('@acme/arena', 'assets/gem.png')).toEqual(new Uint8Array([7]))
    expect(api.requests.at(-1)?.url).toBe(`${SERVED_API}/package?name=%40acme%2Farena&path=assets%2Fgem.png`)
    expect(await fs.readPackageFile('@acme/arena', 'missing.js')).toBeNull()
  })

  it('keeps that route through the write-observing wrapper the Editor opens a project with', async () => {
    const api = fakeServedApi({ 'node_modules/@acme/arena/package.json': '{}' })
    const observed = observeWrites(new ServedFS(api.project, api.fetcher), () => undefined)

    expect(await readPackageFile(observed, '@acme/arena', 'package.json')).toEqual(new TextEncoder().encode('{}'))
    expect(api.requests.at(-1)?.url).toBe(`${SERVED_API}/package?name=%40acme%2Farena&path=package.json`)
  })
})

describe('ServedFS tree and errors', () => {
  it("lists the tree as the editor shows it, without the folders it leaves out", async () => {
    const api = fakeServedApi({ [SCENE]: '{}', 'dist/index.html': '', 'export/game.zip': '', 'src/export/keep.json': '', 'package.json': '{}' })
    const fs = new ServedFS(api.project, api.fetcher)

    const tree = await fs.tree()
    expect(tree.map((node) => node.path)).toEqual(['src', 'package.json'])
    expect(tree[0]?.children?.map((node) => node.path)).toEqual(['src/export', 'src/scenes'])
  })

  it("throws the server's reason when it refuses a request", async () => {
    const refusing: Fetcher = () =>
      Promise.resolve(new Response(JSON.stringify({ error: '"../x" is not a relative path inside the project' }), { status: 400, headers: { 'content-type': 'application/json' } }))
    const fs = new ServedFS({ name: 'g', path: '/g' }, refusing)

    await expect(fs.readText('../x')).rejects.toThrow('read ../x: "../x" is not a relative path inside the project')
    await expect(fs.writeText('../x', '')).rejects.toThrow(/^write \.\.\/x:/)
    await expect(fs.deleteFile('../x')).rejects.toThrow(/^delete \.\.\/x:/)
    await expect(fs.tree()).rejects.toThrow(/^list the project:/)
  })

  it('refuses a tree that is not one', async () => {
    const odd: Fetcher = () => Promise.resolve(new Response(JSON.stringify({ not: 'a tree' }), { status: 200 }))
    await expect(new ServedFS({ name: 'g', path: '/g' }, odd).tree()).rejects.toThrow(/not a tree/)
  })
})

describe('parseTree', () => {
  it('keeps well-formed nodes and refuses any malformed one', () => {
    expect(parseTree([{ name: 'a.json', path: 'a.json', kind: 'file' }])).toEqual([{ name: 'a.json', path: 'a.json', kind: 'file' }])
    expect(parseTree([{ name: 'src', path: 'src', kind: 'dir' }])).toBeNull()
    expect(parseTree([{ name: 'x', path: 'x', kind: 'link' }])).toBeNull()
    expect(parseTree([{ name: 1, path: 'x', kind: 'file' }])).toBeNull()
    expect(parseTree([null])).toBeNull()
    expect(parseTree('src')).toBeNull()
  })
})

describe('findServedProject', () => {
  it('finds the folder the CLI serves, asking with the editor header', async () => {
    const api = fakeServedApi()
    expect(await findServedProject(api.fetcher)).toEqual(api.project)
    expect(api.requests).toEqual([{ method: 'GET', url: SERVED_API, header: '1', keepalive: false }])
  })

  it.each([
    ['a CLI started without a folder', () => Promise.resolve(new Response('{"error":"no folder"}', { status: 404, headers: { 'content-type': 'application/json' } }))],
    ['a dev server answering index.html', () => Promise.resolve(new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }))],
    ['a payload without a path', () => Promise.resolve(new Response('{"name":"x"}', { status: 200, headers: { 'content-type': 'application/json' } }))],
    ['no server at all', () => Promise.reject(new TypeError('Failed to fetch'))],
  ] satisfies [string, Fetcher][])('answers null for %s', async (_what, fetcher) => {
    expect(await findServedProject(fetcher)).toBeNull()
  })
})

describe('parseServedProject', () => {
  it('takes a name and a path, and nothing less', () => {
    expect(parseServedProject({ name: 'g', path: '/g', extra: 1 })).toEqual({ name: 'g', path: '/g' })
    expect(parseServedProject({ name: '', path: '/g' })).toBeNull()
    expect(parseServedProject({ name: 'g' })).toBeNull()
    expect(parseServedProject('g')).toBeNull()
  })
})

describe('ServedFS writes that outlive the page (review of PR #326)', () => {
  /** A fetcher that holds every answer until `answerAll`, recording each request's keepalive. */
  function heldFetcher() {
    const keepalive: boolean[] = []
    const held: (() => void)[] = []
    const fetcher: Fetcher = (_input, init) => {
      keepalive.push(init?.keepalive ?? false)
      return new Promise((resolve) => held.push(() => resolve(new Response(null, { status: 204 }))))
    }
    return { fetcher, keepalive, answerAll: () => held.splice(0).forEach((answer) => answer()) }
  }

  it('sends a write with keepalive while the writes in flight stay within 64 KiB', async () => {
    const api = heldFetcher()
    const fs = new ServedFS({ name: 'g', path: '/g' }, api.fetcher)
    const kib = (n: number): string => 'x'.repeat(n * 1024)
    const writes = [fs.writeText('a.json', kib(30)), fs.writeText('b.json', kib(30)), fs.writeText('c.json', kib(30))]
    expect(api.keepalive).toEqual([true, true, false])
    api.answerAll()
    await Promise.all(writes)

    const next = fs.writeFile('d.bin', new Uint8Array(60 * 1024))
    expect(api.keepalive.at(-1)).toBe(true)
    api.answerAll()
    await next
  })

  it('sends a write larger than 64 KiB without keepalive, which the browser would refuse', async () => {
    const api = heldFetcher()
    const fs = new ServedFS({ name: 'g', path: '/g' }, api.fetcher)
    const write = fs.writeFile('big.glb', new Uint8Array(64 * 1024 + 1))
    expect(api.keepalive).toEqual([false])
    api.answerAll()
    await write
  })
})
