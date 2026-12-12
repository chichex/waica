import type { TreeNode } from './project-fs'
import { SERVED_API, SERVED_API_HEADER, type Fetcher, type ServedProject } from './served-fs'

/** One request the fake API answered. */
export interface ServedRequest {
  method: string
  url: string
  header: string | null
  /** Whether the request asked to outlive the page (`fetch`'s `keepalive`). */
  keepalive: boolean
}

/** A Served Folder held in memory, behind the same API the waica CLI answers (packages/cli/src/project-api.ts). */
export interface FakeServedApi {
  readonly project: ServedProject
  readonly files: Map<string, Uint8Array>
  readonly requests: ServedRequest[]
  /** Answers the API, and any other url (an archetype's art) with four bytes. */
  readonly fetcher: Fetcher
  /** A file's text as the fake folder holds it, or undefined. */
  text(path: string): string | undefined
}

function tree(paths: string[], base = ''): TreeNode[] {
  const children = new Map<string, string[]>()
  for (const path of paths) {
    const [head = '', ...rest] = path.split('/')
    const list = children.get(head) ?? []
    if (rest.length > 0) list.push(rest.join('/'))
    children.set(head, list)
  }
  const nodes: TreeNode[] = [...children].map(([name, below]) => {
    const path = base ? `${base}/${name}` : name
    return below.length > 0 ? { name, path, kind: 'dir', children: tree(below, path) } : { name, path, kind: 'file' }
  })
  return nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1))
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

async function bodyBytes(body: BodyInit | null | undefined): Promise<Uint8Array> {
  if (typeof body === 'string') return new TextEncoder().encode(body)
  if (body instanceof Uint8Array) return body
  return new Uint8Array(await new Response(body).arrayBuffer())
}

/** A request for one file of the fake folder. */
interface FileRequest {
  method: string
  path: string
  body: BodyInit | null | undefined
}

/** The fake folder's answer to a file request. */
async function answerFile(files: Map<string, Uint8Array>, { method, path, body }: FileRequest): Promise<Response> {
  if (method === 'PUT') {
    files.set(path, await bodyBytes(body))
    return new Response(null, { status: 204 })
  }
  const bytes = files.get(path)
  if (!bytes) return json(404, { error: `no file at ${path}` })
  if (method === 'DELETE') {
    files.delete(path)
    return new Response(null, { status: 204 })
  }
  return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'application/octet-stream' } })
}

/** A file of an installed package, read-only, as the CLI serves it (packages/cli/src/project-package.ts). */
function answerPackage(files: Map<string, Uint8Array>, method: string, url: URL): Promise<Response> {
  if (method !== 'GET') return Promise.resolve(json(405, { error: 'read-only' }))
  const path = `node_modules/${url.searchParams.get('name') ?? ''}/${url.searchParams.get('path') ?? ''}`
  return answerFile(files, { method, path, body: undefined })
}

/** One API request as the fake records it. */
function recorded(url: string, init: RequestInit | undefined): ServedRequest {
  return {
    method: init?.method ?? 'GET',
    url,
    header: new Headers(init?.headers).get(SERVED_API_HEADER),
    keepalive: init?.keepalive ?? false,
  }
}

/** The fetcher answering the API over `files`, recording each request in `requests`. */
function apiFetcher(project: ServedProject, files: Map<string, Uint8Array>, requests: ServedRequest[]): Fetcher {
  return (input, init) => {
    if (!input.startsWith(SERVED_API)) return Promise.resolve(new Response(new Uint8Array([1, 2, 3, 4])))
    const request = recorded(input, init)
    requests.push(request)
    const { method, header } = request
    if (header !== '1') return Promise.resolve(json(403, { error: `refused: the request lacks ${SERVED_API_HEADER}` }))
    const url = new URL(input, 'http://localhost')
    if (url.pathname === SERVED_API) return Promise.resolve(json(200, project))
    if (url.pathname === `${SERVED_API}/tree`) return Promise.resolve(json(200, tree([...files.keys()])))
    if (url.pathname === `${SERVED_API}/package`) return answerPackage(files, method, url)
    return answerFile(files, { method, path: url.searchParams.get('path') ?? '', body: init?.body })
  }
}

/** A fake API over `initial` (text or bytes by project path). */
export function fakeServedApi(
  initial: Record<string, string | Uint8Array> = {},
  project: ServedProject = { name: 'served-game', path: '/home/me/served-game' },
): FakeServedApi {
  const files = new Map<string, Uint8Array>(
    Object.entries(initial).map(([path, content]) => [path, typeof content === 'string' ? new TextEncoder().encode(content) : content]),
  )
  const requests: ServedRequest[] = []
  return {
    project,
    files,
    requests,
    fetcher: apiFetcher(project, files, requests),
    text: (path) => {
      const bytes = files.get(path)
      return bytes ? new TextDecoder().decode(bytes) : undefined
    },
  }
}
