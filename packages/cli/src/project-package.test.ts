import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { PROJECT_API, PROJECT_API_HEADER } from './project-api.js'
import { ProjectFolder } from './project-folder.js'
import { createEditorServer, EDITOR_HOST } from './server.js'

// Issue #303 (ADR 0051): a Served Folder's editor reads the archetype package
// the Project names, and nothing else in node_modules.

interface Reply {
  status: number
  body: string
}

function send(port: number, url: string, { headers, method = 'GET' }: { headers: Record<string, string>; method?: string }): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path: url, headers, agent: false }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }))
    })
    req.on('error', reject)
    req.end()
  })
}

const SECRET = 'top secret, outside the package'
const ARENA = '@acme/waica-arena'

const packageUrl = (name: string, file: string): string =>
  `${PROJECT_API}/package?name=${encodeURIComponent(name)}&path=${encodeURIComponent(file)}`

let parent: string
let server: Server
let port: number
let editor: Record<string, string>

beforeAll(async () => {
  parent = await mkdtemp(path.join(os.tmpdir(), 'waica-package-'))
  const root = path.join(parent, 'my-game')
  // The package lives outside the project and is linked in, as pnpm or a file: dependency leaves it.
  const arena = path.join(parent, 'arena-source')
  await mkdir(path.join(arena, 'assets'), { recursive: true })
  await mkdir(path.join(arena, 'node_modules/helper'), { recursive: true })
  await writeFile(path.join(arena, 'package.json'), JSON.stringify({ name: ARENA, version: '1.0.0' }))
  await writeFile(path.join(arena, 'manifest.js'), 'export const ARCHETYPE = {}\n')
  await writeFile(path.join(arena, 'node_modules/helper/index.js'), SECRET)
  await writeFile(path.join(parent, 'secret.txt'), SECRET)
  await symlink(path.join(parent, 'secret.txt'), path.join(arena, 'assets/escape.png'))
  await mkdir(path.join(root, 'src'), { recursive: true })
  await mkdir(path.join(root, 'node_modules/@acme'), { recursive: true })
  await mkdir(path.join(root, 'node_modules/other'), { recursive: true })
  await writeFile(path.join(root, 'node_modules/other/index.js'), SECRET)
  await symlink(arena, path.join(root, 'node_modules', ARENA), 'dir')
  await writeFile(path.join(root, 'src/game.json'), JSON.stringify({ archetype: 'arena', archetypePackage: ARENA }))
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ dependencies: { [ARENA]: '^1.0.0', other: '1.0.0' } }))
  const editorRoot = path.join(parent, 'editor')
  await mkdir(editorRoot)
  await writeFile(path.join(editorRoot, 'index.html'), '<!doctype html>')
  server = createEditorServer(editorRoot, '1.2.3', await ProjectFolder.open(root))
  await new Promise<void>((resolve) => server.listen(0, EDITOR_HOST, resolve))
  port = (server.address() as AddressInfo).port
  editor = { host: `localhost:${port}`, [PROJECT_API_HEADER]: '1' }
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  await rm(parent, { recursive: true, force: true })
})

describe('the Served Folder API: the archetype package (ADR 0051)', () => {
  it("serves the named package's own files, through the link the install left", async () => {
    const reply = await send(port, packageUrl(ARENA, 'manifest.js'), { headers: editor })

    expect(reply).toEqual({ status: 200, body: 'export const ARCHETYPE = {}\n' })
    expect((await send(port, packageUrl(ARENA, 'missing.js'), { headers: editor })).status).toBe(404)
  })

  it('refuses a page that is not the editor, as every route of the API does', async () => {
    expect((await send(port, packageUrl(ARENA, 'manifest.js'), { headers: { host: `localhost:${port}` } })).status).toBe(403)
  })

  it('refuses any other package, even one package.json declares', async () => {
    const reply = await send(port, packageUrl('other', 'index.js'), { headers: editor })

    expect(reply.status).toBe(403)
    expect(reply.body).toContain("other is not the archetype package this project's src/game.json names")
    expect(reply.body).not.toContain(SECRET)
  })

  it.each([
    ['a parent segment', '../secret.txt', 400],
    ['a parent segment through the project', '../../other/index.js', 400],
    ['the package’s own dependency', 'node_modules/helper/index.js', 400],
    ['a link inside the package leading out', 'assets/escape.png', 403],
  ])('refuses %s', async (_what, file, status) => {
    const reply = await send(port, packageUrl(ARENA, file), { headers: editor })

    expect(reply.status).toBe(status)
    expect(reply.body).not.toContain(SECRET)
  })

  it('is read-only, and the file API still refuses node_modules', async () => {
    expect((await send(port, packageUrl(ARENA, 'manifest.js'), { headers: editor, method: 'PUT' })).status).toBe(405)
    expect((await send(port, `${PROJECT_API}/file?path=${encodeURIComponent(`node_modules/${ARENA}/manifest.js`)}`, { headers: editor })).status).toBe(400)
  })
})

describe('the archetype package route when the Project does not name or declare it', () => {
  it('refuses a package src/game.json names but package.json does not declare', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'waica-package-undeclared-'))
    await mkdir(path.join(root, 'src'))
    await mkdir(path.join(root, 'node_modules/loose'), { recursive: true })
    await writeFile(path.join(root, 'node_modules/loose/manifest.js'), SECRET)
    await writeFile(path.join(root, 'src/game.json'), JSON.stringify({ archetypePackage: 'loose' }))
    await writeFile(path.join(root, 'package.json'), '{}')
    const editorServer = createEditorServer(parent, '1.2.3', await ProjectFolder.open(root))
    await new Promise<void>((resolve) => editorServer.listen(0, EDITOR_HOST, resolve))
    const otherPort = (editorServer.address() as AddressInfo).port
    try {
      const reply = await send(otherPort, packageUrl('loose', 'manifest.js'), { headers: { host: `localhost:${otherPort}`, [PROJECT_API_HEADER]: '1' } })
      expect(reply.status).toBe(403)
      expect(reply.body).toContain("loose is not declared in this project's package.json")
    } finally {
      await new Promise((resolve) => editorServer.close(resolve))
      await rm(root, { recursive: true, force: true })
    }
  })
})

// Review of PR #330: a link may lead anywhere, so only a folder that is the package is served from.
describe('the archetype package route when node_modules/<name> is no such package', () => {
  it.each([
    ['a folder with no package.json', null],
    ['a package of another name', JSON.stringify({ name: 'someone-else' })],
  ])('refuses a link to %s, and serves none of its files', async (_what, packageJson) => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'waica-package-home-'))
    const root = path.join(home, 'game')
    await mkdir(path.join(root, 'src'), { recursive: true })
    await mkdir(path.join(root, 'node_modules'))
    await writeFile(path.join(home, 'secret.txt'), SECRET)
    if (packageJson !== null) await writeFile(path.join(home, 'package.json'), packageJson)
    // node_modules/loose leads to the folder holding the Project, as a link to ~ would.
    await symlink(home, path.join(root, 'node_modules/loose'), 'dir')
    await writeFile(path.join(root, 'src/game.json'), JSON.stringify({ archetypePackage: 'loose' }))
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ dependencies: { loose: 'file:..' } }))
    const editorServer = createEditorServer(parent, '1.2.3', await ProjectFolder.open(root))
    await new Promise<void>((resolve) => editorServer.listen(0, EDITOR_HOST, resolve))
    const otherPort = (editorServer.address() as AddressInfo).port
    try {
      const reply = await send(otherPort, packageUrl('loose', 'secret.txt'), { headers: { host: `localhost:${otherPort}`, [PROJECT_API_HEADER]: '1' } })
      expect(reply.status).toBe(403)
      expect(reply.body).toContain("node_modules/loose is not the package loose: its package.json does not name it")
      expect(reply.body).not.toContain(SECRET)
    } finally {
      await new Promise((resolve) => editorServer.close(resolve))
      await rm(home, { recursive: true, force: true })
    }
  })
})
