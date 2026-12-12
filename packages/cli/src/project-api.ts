import type { IncomingMessage, ServerResponse } from 'node:http'
import { ProjectPathError, projectPathSegments, type ProjectFolder } from './project-folder.js'
import { readProjectPackageFile } from './project-package.js'

/**
 * The Served Folder's file API (ADR 0048), under one prefix of the editor's
 * own server. The editor's `ServedFS` (packages/editor/src/fs/served-fs.ts)
 * speaks it, with its own copy of this prefix and of the header, which
 * project-api.test.ts pins to these.
 */
export const PROJECT_API = '/__waica/project'

/**
 * The header every API request carries. A page of another origin can only
 * add it through a CORS preflight, which this server never approves, and an
 * `<img>`, `<script>` or `<form>` cannot add it at all.
 */
export const PROJECT_API_HEADER = 'x-waica-editor'

/** A write larger than this is refused (413): the biggest file the editor writes is an imported model or sound. */
export const MAX_WRITE_BYTES = 128 * 1024 * 1024

/** True for any url under `PROJECT_API`. */
export function isProjectApi(url: string): boolean {
  const pathname = url.split(/[?#]/, 1)[0] ?? url
  return pathname === PROJECT_API || pathname.startsWith(`${PROJECT_API}/`)
}

/** The names this server answers to on `port`: the loopback ones only. */
function loopbackHosts(port: number): string[] {
  return [`localhost:${port}`, `127.0.0.1:${port}`]
}

/**
 * Why a request may not use the API, or null when it may. Only a page this
 * server served may: the Host must be a loopback name on the port the request
 * came in on (a DNS-rebound name is refused), an Origin, when the browser sends
 * one, must be that same origin, a `Sec-Fetch-Site`, when sent, must say
 * same-origin, and the request must carry `PROJECT_API_HEADER`.
 */
export function requestRejection(req: IncomingMessage): string | null {
  const hosts = loopbackHosts(req.socket.localPort ?? 0)
  const host = req.headers.host ?? ''
  if (!hosts.includes(host)) return `host "${host}" is not this server's loopback address`
  const origin = req.headers.origin
  if (origin !== undefined && !hosts.some((allowed) => origin === `http://${allowed}`)) {
    return `origin "${origin}" is not the editor's`
  }
  const site = req.headers['sec-fetch-site']
  if (site !== undefined && site !== 'same-origin') return `a ${site} request`
  if (req.headers[PROJECT_API_HEADER] !== '1') return `the request lacks ${PROJECT_API_HEADER}`
  return null
}

/**
 * Answers before the request's body was read (a refusal, a failure): the
 * unread rest would hold the connection, so it closes after this answer.
 */
function refuse({ req, res }: Pick<Exchange, 'req' | 'res'>, status: number, body: unknown): void {
  if (!req.complete) res.setHeader('connection', 'close')
  sendJson(res, status, body)
}

/** What the editor hears for each disk failure: a stable reason, never a path on this computer. */
const DISK_FAILURES: Readonly<Record<string, string>> = {
  EACCES: 'permission denied',
  EPERM: 'permission denied',
  EROFS: 'the disk is read-only',
  ENOSPC: 'the disk is full',
  EDQUOT: 'the disk quota is used up',
  ENAMETOOLONG: 'the name is too long for the disk',
  EBUSY: 'the file is busy',
  EMFILE: 'too many files are open',
}

/** The public reason for an unexpected failure; the full error stays in the CLI's terminal. */
function publicReason(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code
  if (typeof code === 'string' && Object.hasOwn(DISK_FAILURES, code)) return `${DISK_FAILURES[code]} (${code})`
  return 'the waica CLI could not do that: its terminal says why'
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(text)
}

/** The request's body, at most `MAX_WRITE_BYTES`; null when it is larger. */
async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  if (Number(req.headers['content-length'] ?? 0) > MAX_WRITE_BYTES) return null
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.byteLength
    if (size > MAX_WRITE_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** One API request being answered. */
interface Exchange {
  readonly req: IncomingMessage
  readonly res: ServerResponse
  readonly url: URL
}

/** The `path` query parameter of a file request; a `ProjectPathError` without one. */
function filePath(url: URL): string {
  const projectPath = url.searchParams.get('path')
  if (projectPath === null) throw new ProjectPathError('the request names no path', 400)
  return projectPath
}

async function answerRead(folder: ProjectFolder, { res, url }: Exchange): Promise<void> {
  const projectPath = filePath(url)
  const bytes = await folder.read(projectPath)
  if (bytes === null) {
    sendJson(res, 404, { error: `no file at ${projectPath}` })
    return
  }
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': bytes.byteLength,
    'cache-control': 'no-store',
  })
  res.end(bytes)
}

async function answerWrite(folder: ProjectFolder, { req, res, url }: Exchange): Promise<void> {
  const projectPath = filePath(url)
  // A refused path is refused before its body is read; the folder checks the disk once it is.
  projectPathSegments(projectPath)
  const body = await readBody(req)
  if (body === null) {
    refuse({ req, res }, 413, { error: `a file larger than ${MAX_WRITE_BYTES} bytes` })
    return
  }
  await folder.write(projectPath, body)
  res.writeHead(204, { 'cache-control': 'no-store' }).end()
}

async function answerDelete(folder: ProjectFolder, { res, url }: Exchange): Promise<void> {
  const projectPath = filePath(url)
  if (await folder.remove(projectPath)) res.writeHead(204, { 'cache-control': 'no-store' }).end()
  else sendJson(res, 404, { error: `no file at ${projectPath}` })
}

/** What each method does to the file a `file?path=` request names. */
const FILE_METHODS: Readonly<Record<string, (folder: ProjectFolder, exchange: Exchange) => Promise<void>>> = {
  GET: answerRead,
  PUT: answerWrite,
  DELETE: answerDelete,
}

/** A file of the archetype package the folder's game names (ADR 0051), read-only. */
async function answerPackageRead(folder: ProjectFolder, { res, url }: Exchange): Promise<void> {
  const name = url.searchParams.get('name')
  const bytes = await readProjectPackageFile(folder.root, name, url.searchParams.get('path'))
  if (bytes === null) {
    sendJson(res, 404, { error: `no file at ${url.searchParams.get('path') ?? ''} in ${name ?? ''}` })
    return
  }
  res.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': bytes.byteLength,
    'cache-control': 'no-store',
  })
  res.end(bytes)
}

async function route(folder: ProjectFolder, exchange: Exchange): Promise<void> {
  const { req, res, url } = exchange
  if (url.pathname === `${PROJECT_API}/file`) {
    const method = Object.hasOwn(FILE_METHODS, req.method ?? '') ? FILE_METHODS[req.method ?? ''] : undefined
    if (method) await method(folder, exchange)
    else res.writeHead(405, { allow: Object.keys(FILE_METHODS).join(', ') }).end()
    return
  }
  if (req.method !== 'GET') {
    res.writeHead(405, { allow: 'GET' }).end()
    return
  }
  if (url.pathname === PROJECT_API) sendJson(res, 200, { name: folder.name, path: folder.root })
  else if (url.pathname === `${PROJECT_API}/tree`) sendJson(res, 200, await folder.tree())
  else if (url.pathname === `${PROJECT_API}/package`) await answerPackageRead(folder, exchange)
  else sendJson(res, 404, { error: `no such endpoint: ${url.pathname}` })
}

/**
 * Answers one request under `PROJECT_API`: refused (403) unless
 * `requestRejection` lets it through, 404 when the CLI serves no folder.
 * No response carries a CORS header, so no other origin ever reads one.
 */
export async function handleProjectApi(
  folder: ProjectFolder | null,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const rejection = requestRejection(req)
  if (rejection !== null) {
    refuse({ req, res }, 403, { error: `refused: ${rejection}` })
    return
  }
  if (folder === null) {
    refuse({ req, res }, 404, { error: 'this waica serves no project folder: start it as `waica <folder>`' })
    return
  }
  const url = new URL(req.url ?? '/', 'http://localhost')
  try {
    await route(folder, { req, res, url })
  } catch (error) {
    if (error instanceof ProjectPathError) {
      refuse({ req, res }, error.status, { error: error.message })
      return
    }
    console.error(`waica: ${req.method ?? 'GET'} ${url.searchParams.get('path') ?? url.pathname} failed:`, error)
    refuse({ req, res }, 500, { error: publicReason(error) })
  }
}
