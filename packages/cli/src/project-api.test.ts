import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer, request, type Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { MAX_WRITE_BYTES, PROJECT_API, PROJECT_API_HEADER } from './project-api.js'
import { ProjectFolder } from './project-folder.js'
import { createEditorServer, EDITOR_HOST, listenWithRetry } from './server.js'

interface Reply {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: Buffer
}

interface Send {
  method?: string
  path: string
  headers?: Record<string, string | undefined>
  body?: string | Buffer
}

/** One raw HTTP request to `port`: every header as given, Host and Origin included. */
function send(port: number, { method = 'GET', path: url, headers = {}, body }: Send): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const defined = Object.fromEntries(Object.entries(headers).filter((entry): entry is [string, string] => entry[1] !== undefined))
    const req = request({ host: '127.0.0.1', port, method, path: url, headers: defined, agent: false }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

/** What the files outside the served folder hold. */
const SECRET = 'top secret, outside the project'

const fileUrl = (projectPath: string): string => `${PROJECT_API}/file?path=${encodeURIComponent(projectPath)}`

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, EDITOR_HOST, resolve))
  return (server.address() as AddressInfo).port
}

let parent: string
let root: string
let server: Server
let port: number
/** The headers the editor's own page sends. */
let editor: Record<string, string>
/** The editor's headers on a write, which a browser sends with an Origin. */
let editorWrite: Record<string, string>

beforeAll(async () => {
  parent = await mkdtemp(path.join(os.tmpdir(), 'waica-api-'))
  root = path.join(parent, 'my-game')
  await mkdir(path.join(root, 'src/scenes'), { recursive: true })
  await mkdir(path.join(parent, 'outside'))
  await writeFile(path.join(root, 'src/scenes/main.scene.json'), '{"entities":[]}\n')
  await writeFile(path.join(parent, 'secret.txt'), SECRET)
  await writeFile(path.join(parent, 'outside/secret.txt'), SECRET)
  await symlink(path.join(parent, 'outside'), path.join(root, 'src/escape'), 'dir')
  const editorRoot = path.join(parent, 'editor')
  await mkdir(editorRoot)
  await writeFile(path.join(editorRoot, 'index.html'), '<!doctype html>')
  server = createEditorServer(editorRoot, '1.2.3', await ProjectFolder.open(root))
  port = await listen(server)
  editor = { host: `localhost:${port}`, [PROJECT_API_HEADER]: '1' }
  editorWrite = { ...editor, origin: `http://localhost:${port}` }
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  await rm(parent, { recursive: true, force: true })
})

describe('the Served Folder API: what the editor asks', () => {
  it('names the folder it serves', async () => {
    const reply = await send(port, { path: PROJECT_API, headers: editor })
    expect(reply.status).toBe(200)
    expect(reply.headers['access-control-allow-origin']).toBeUndefined()
    expect(JSON.parse(reply.body.toString())).toEqual({ name: 'my-game', path: await realpath(root) })
  })

  it('writes, reads, lists and deletes a file', async () => {
    const put = await send(port, { method: 'PUT', path: fileUrl('src/art/dog.png'), headers: editorWrite, body: Buffer.from([137, 80, 78, 71]) })
    expect(put.status).toBe(204)
    expect([...(await readFile(path.join(root, 'src/art/dog.png')))]).toEqual([137, 80, 78, 71])

    const get = await send(port, { path: fileUrl('src/art/dog.png'), headers: { ...editor, 'sec-fetch-site': 'same-origin' } })
    expect(get.status).toBe(200)
    expect(get.headers['cache-control']).toBe('no-store')
    expect([...get.body]).toEqual([137, 80, 78, 71])

    const tree = await send(port, { path: `${PROJECT_API}/tree`, headers: { ...editor, host: `127.0.0.1:${port}` } })
    expect(JSON.parse(tree.body.toString())).toMatchObject([{ path: 'src', children: [{ path: 'src/art' }, { path: 'src/scenes' }] }])

    expect((await send(port, { method: 'DELETE', path: fileUrl('src/art/dog.png'), headers: { ...editor, origin: `http://127.0.0.1:${port}` } })).status).toBe(204)
    expect((await send(port, { path: fileUrl('src/art/dog.png'), headers: editor })).status).toBe(404)
  })
})

describe('the Served Folder API: path traversal', () => {
  it.each([
    ['a parent segment', '../secret.txt'],
    ['a parent segment after a folder', 'src/../../secret.txt'],
    ['an absolute path', path.join(os.tmpdir(), 'secret.txt')],
    ['a backslash', '..\\secret.txt'],
    ['the git folder', '.git/config'],
  ])('refuses to read %s (400)', async (_what, projectPath) => {
    const reply = await send(port, { path: fileUrl(projectPath), headers: editor })
    expect(reply.status).toBe(400)
    expect(reply.body.toString()).not.toContain(SECRET)
  })

  it('refuses a percent-encoded parent segment, written straight into the query', async () => {
    expect((await send(port, { path: `${PROJECT_API}/file?path=%2e%2e%2fsecret.txt`, headers: editor })).status).toBe(400)
  })

  it('refuses a file request that names no path', async () => {
    expect((await send(port, { path: `${PROJECT_API}/file`, headers: editor })).status).toBe(400)
  })

  it('refuses to write or delete outside the folder, and leaves it untouched', async () => {
    expect((await send(port, { method: 'PUT', path: fileUrl('../planted.txt'), headers: editorWrite, body: 'x' })).status).toBe(400)
    expect(existsSync(path.join(parent, 'planted.txt'))).toBe(false)
    expect((await send(port, { method: 'DELETE', path: fileUrl('../secret.txt'), headers: editorWrite })).status).toBe(400)
    expect(await readFile(path.join(parent, 'secret.txt'), 'utf8')).toBe(SECRET)
  })

  it('refuses to follow a symbolic link out of the folder (403)', async () => {
    expect((await send(port, { path: fileUrl('src/escape/secret.txt'), headers: editor })).status).toBe(403)
    expect((await send(port, { method: 'PUT', path: fileUrl('src/escape/planted.txt'), headers: editorWrite, body: 'x' })).status).toBe(403)
    expect(existsSync(path.join(parent, 'outside/planted.txt'))).toBe(false)
  })
})

/** Who else may knock: every one is refused. */
const STRANGERS: [string, (port: number) => Record<string, string>][] = [
  ['another site', (p) => ({ origin: 'https://evil.example', host: `localhost:${p}` })],
  ['an opaque origin', (p) => ({ origin: 'null', host: `localhost:${p}` })],
  ['another port on localhost', (p) => ({ origin: `http://localhost:${p + 1}`, host: `localhost:${p}` })],
  ['https on the same host', (p) => ({ origin: `https://localhost:${p}`, host: `localhost:${p}` })],
  ['a DNS-rebound name', (p) => ({ origin: `http://evil.example:${p}`, host: `evil.example:${p}` })],
  ['a cross-site fetch', (p) => ({ host: `localhost:${p}`, 'sec-fetch-site': 'cross-site' })],
  ['a same-site fetch', (p) => ({ host: `localhost:${p}`, 'sec-fetch-site': 'same-site' })],
]

describe('the Served Folder API: requests from anywhere but the editor', () => {
  it.each(STRANGERS)('refuses %s (403) and writes nothing', async (_what, headers) => {
    const reply = await send(port, { method: 'PUT', path: fileUrl('src/scenes/main.scene.json'), headers: { ...headers(port), [PROJECT_API_HEADER]: '1' }, body: 'pwned' })
    expect(reply.status).toBe(403)
    expect(reply.headers['access-control-allow-origin']).toBeUndefined()
    expect(await readFile(path.join(root, 'src/scenes/main.scene.json'), 'utf8')).toBe('{"entities":[]}\n')
  })

  it('refuses a request without the editor header, as a form or an <img> sends it', async () => {
    const reply = await send(port, { path: fileUrl('src/scenes/main.scene.json'), headers: { host: `localhost:${port}` } })
    expect(reply.status).toBe(403)
    expect(reply.body.toString()).not.toContain('entities')
  })

  it('refuses to read for another origin, too', async () => {
    const reply = await send(port, { path: PROJECT_API, headers: { ...editor, origin: 'https://evil.example' } })
    expect(reply.status).toBe(403)
    expect(reply.body.toString()).not.toContain(root)
  })

  it('never approves a CORS preflight', async () => {
    const preflight = { host: `localhost:${port}`, origin: 'https://evil.example', 'access-control-request-method': 'PUT', 'access-control-request-headers': PROJECT_API_HEADER }
    const reply = await send(port, { method: 'OPTIONS', path: fileUrl('src/scenes/main.scene.json'), headers: preflight })
    expect(reply.status).toBe(403)
    expect(reply.headers['access-control-allow-origin']).toBeUndefined()
    expect(reply.headers['access-control-allow-headers']).toBeUndefined()
  })
})

describe('the Served Folder API: limits', () => {
  it('refuses a write larger than the limit (413)', async () => {
    const tooBig = { ...editorWrite, 'content-length': String(MAX_WRITE_BYTES + 1) }
    expect((await send(port, { method: 'PUT', path: fileUrl('src/big.bin'), headers: tooBig })).status).toBe(413)
    expect(existsSync(path.join(root, 'src/big.bin'))).toBe(false)
  })

  it('refuses other methods (405)', async () => {
    expect((await send(port, { method: 'POST', path: fileUrl('src/x.json'), headers: editorWrite })).status).toBe(405)
    expect((await send(port, { method: 'PUT', path: PROJECT_API, headers: editorWrite })).status).toBe(405)
  })

  it('still serves the editor itself and only GETs it', async () => {
    expect((await send(port, { path: '/' })).status).toBe(200)
    expect((await send(port, { method: 'PUT', path: '/index.html' })).status).toBe(405)
  })
})

/** The editor's PUT to `url`, announcing 64 MiB but sending 1 KiB: resolves with the status as soon as one comes. */
function putPartially(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const headers = { ...editorWrite, 'content-length': String(64 * 1024 * 1024) }
    const req = request({ host: '127.0.0.1', port, method: 'PUT', path: url, agent: false, headers }, (res) => {
      resolve(res.statusCode ?? 0)
      req.destroy()
    })
    req.on('error', reject)
    req.write(Buffer.alloc(1024))
  })
}

describe('the Served Folder API: refusals before work (review of PR #326)', () => {
  it('refuses a write to a refused path before reading its body (400)', async () => {
    expect(await putPartially(fileUrl('../outside.bin'))).toBe(400)
    expect(await putPartially(fileUrl('.git/config'))).toBe(400)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'answers a failure of the disk with a stable reason, never its paths (500)',
    async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      await mkdir(path.join(root, 'src/locked'))
      await chmod(path.join(root, 'src/locked'), 0o555)
      try {
        const reply = await send(port, { method: 'PUT', path: fileUrl('src/locked/x.json'), headers: editorWrite, body: '{}' })
        expect(reply.status).toBe(500)
        expect(JSON.parse(reply.body.toString())).toEqual({ error: 'permission denied (EACCES)' })
        expect(reply.body.toString()).not.toContain(parent)
        expect(String(logged.mock.calls[0]?.[0])).toContain('src/locked/x.json')
      } finally {
        await chmod(path.join(root, 'src/locked'), 0o755)
        logged.mockRestore()
      }
    },
  )
})

describe('an editor server with no folder', () => {
  it('answers the API with 404', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'waica-api-none-'))
    const server = createEditorServer(parent, '1.2.3')
    const port = await listen(server)
    try {
      const reply = await send(port, { path: PROJECT_API, headers: { host: `localhost:${port}`, [PROJECT_API_HEADER]: '1' } })
      expect(reply.status).toBe(404)
      expect(JSON.parse(reply.body.toString())).toEqual({ error: 'this waica serves no project folder: start it as `waica <folder>`' })
    } finally {
      await new Promise((resolve) => server.close(resolve))
      await rm(parent, { recursive: true, force: true })
    }
  })
})

describe("the editor's copy of the API's names", () => {
  it('is the same prefix and header', async () => {
    const editorSource = await readFile(new URL('../../editor/src/fs/served-fs.ts', import.meta.url), 'utf8')
    expect(editorSource).toContain(`export const SERVED_API = '${PROJECT_API}'`)
    expect(editorSource).toContain(`export const SERVED_API_HEADER = '${PROJECT_API_HEADER}'`)
  })
})

/** Whether a TCP connection to `host:port` opens within a second. */
function connects(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port })
    const settle = (opened: boolean): void => {
      socket.destroy()
      resolve(opened)
    }
    socket.setTimeout(1000, () => settle(false))
    socket.once('connect', () => settle(true))
    socket.once('error', () => settle(false))
  })
}

describe('where the CLI listens (review of PR #326)', () => {
  it('binds every port it opens on EDITOR_HOST, the loopback address', async () => {
    const source = await readFile(path.join(import.meta.dirname, 'cli.ts'), 'utf8')
    const binds = [...source.matchAll(/(listenWithRetry|listenOnFreePort)\(([^)]*)\)/g)].map((match) => match[2] ?? '')
    expect(binds.length).toBeGreaterThan(0)
    for (const args of binds) expect(args.split(',').map((arg) => arg.trim())).toContain('EDITOR_HOST')
    expect(source).not.toMatch(/\.listen\(/)
    expect(EDITOR_HOST).toBe('127.0.0.1')
  })

  it('is not reachable on the network addresses of this computer', async () => {
    const server = createServer((_req, res) => res.end())
    await listenWithRetry(server, 0, EDITOR_HOST, 1, 0)
    try {
      const { address, port } = server.address() as AddressInfo
      expect(address).toBe('127.0.0.1')
      const external = Object.values(os.networkInterfaces()).flat().filter((info) => info?.family === 'IPv4' && !info.internal)
      for (const info of external) expect(await connects(info?.address ?? '', port)).toBe(false)
      expect(await connects('127.0.0.1', port)).toBe(true)
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
