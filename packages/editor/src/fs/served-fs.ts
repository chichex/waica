import { isExcludedEntry, type ProjectFS, type TreeNode } from './project-fs'

/**
 * The Served Folder's file API on the editor's own origin (ADR 0048): the
 * `waica <dir>` server answers it (packages/cli/src/project-api.ts, whose
 * test pins these two names to its own).
 */
export const SERVED_API = '/__waica/project'

/** The header the server requires on every API request; another origin cannot add it without a preflight it never gets. */
export const SERVED_API_HEADER = 'x-waica-editor'

/** The folder the CLI serves, as its API names it. */
export interface ServedProject {
  /** The folder's own name, shown as the project's. */
  readonly name: string
  /** Its absolute path on the computer running the CLI. */
  readonly path: string
}

/** What answers a request: `fetch`, or a test's stand-in. */
export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

const HEADERS = { [SERVED_API_HEADER]: '1' }

/**
 * The bytes a page may have in flight in requests that outlive it (`fetch`'s
 * `keepalive`): a browser refuses a keepalive request past this, all of the
 * page's in flight counted together.
 */
const KEEPALIVE_BUDGET = 64 * 1024

/** The keepalive bytes this page has in flight, every `ServedFS` together, since the browser counts them per page. */
let keepaliveInFlight = 0

/** A write body's size in bytes, as the request will carry it. */
function byteSize(body: string | Uint8Array): number {
  return typeof body === 'string' ? new TextEncoder().encode(body).byteLength : body.byteLength
}

/** `value[key]`, read without trusting it: whatever an API answer holds there, or undefined. */
function field(value: object, key: string): unknown {
  return Reflect.get(value, key)
}

/** The served project in an API answer, or null when it is not one. */
export function parseServedProject(value: unknown): ServedProject | null {
  if (typeof value !== 'object' || value === null) return null
  const name = field(value, 'name')
  const path = field(value, 'path')
  if (typeof name !== 'string' || typeof path !== 'string' || name === '' || path === '') return null
  return { name, path }
}

/**
 * The folder the CLI that served this page serves, or null: no CLI (the
 * editor's dev server, a static host), a CLI started without a folder, or
 * any failure. Never throws.
 */
export async function findServedProject(fetcher: Fetcher = (input, init) => fetch(input, init)): Promise<ServedProject | null> {
  try {
    const res = await fetcher(SERVED_API, { headers: { ...HEADERS, accept: 'application/json' }, cache: 'no-store' })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return null
    return parseServedProject(await res.json())
  } catch {
    return null
  }
}

/** One node of the API's tree, checked, or null when it is not one. */
function parseNode(value: unknown): TreeNode | null {
  if (typeof value !== 'object' || value === null) return null
  const name = field(value, 'name')
  const path = field(value, 'path')
  const kind = field(value, 'kind')
  if (typeof name !== 'string' || typeof path !== 'string') return null
  if (kind === 'file') return { name, path, kind }
  const children = kind === 'dir' ? parseTree(field(value, 'children'), path) : null
  return children === null ? null : { name, path, kind: 'dir', children }
}

/**
 * The API's tree as the editor shows it: checked node by node, without the
 * entries the editor's tree leaves out (`isExcludedEntry`); null when the
 * answer is not a tree.
 */
export function parseTree(value: unknown, base = ''): TreeNode[] | null {
  if (!Array.isArray(value)) return null
  const nodes: TreeNode[] = []
  for (const item of value) {
    const node = parseNode(item)
    if (node === null) return null
    if (!isExcludedEntry(node.name, base)) nodes.push(node)
  }
  return nodes
}

/** The error a failed API request throws: the method, the path and the server's reason. */
async function apiError(res: Response, what: string): Promise<Error> {
  let reason = `${res.status} ${res.statusText}`.trim()
  try {
    const body: unknown = await res.json()
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') reason = body.error
  } catch {
    // No JSON reason: the status stands.
  }
  return new Error(`${what}: ${reason}`)
}

/**
 * The files of the folder `waica <dir>` serves, read and written through its
 * API: plain files on disk, as a picked folder's, in any browser.
 */
export class ServedFS implements ProjectFS {
  readonly kind = 'served'

  constructor(
    readonly project: ServedProject,
    private readonly fetcher: Fetcher = (input, init) => fetch(input, init),
  ) {}

  get name(): string {
    return this.project.name
  }

  get diskPath(): string {
    return this.project.path
  }

  private file(path: string, init: RequestInit = {}): Promise<Response> {
    const url = `${SERVED_API}/file?path=${encodeURIComponent(path)}`
    return this.fetcher(url, { ...init, headers: HEADERS, cache: 'no-store' })
  }

  /** A file's response, or null when the server has no file there. */
  private async read(path: string): Promise<Response | null> {
    const res = await this.file(path)
    if (res.status === 404) return null
    if (!res.ok) throw await apiError(res, `read ${path}`)
    return res
  }

  async readText(path: string): Promise<string | null> {
    const res = await this.read(path)
    return res === null ? null : res.text()
  }

  async readFile(path: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const res = await this.read(path)
    return res === null ? null : new Uint8Array(await res.arrayBuffer())
  }

  /**
   * Sends a write at once, before the first await: the editor flushes its
   * pending writes as the page hides or closes, and a plain request may die
   * with the page. Within the browser's keepalive budget the request
   * outlives it; a larger write (a big scene, an imported model) is sent
   * without, and may still be lost if the tab closes while it is in flight.
   */
  private async write(path: string, body: string | Uint8Array<ArrayBuffer>): Promise<void> {
    const size = byteSize(body)
    const keepalive = keepaliveInFlight + size <= KEEPALIVE_BUDGET
    if (keepalive) keepaliveInFlight += size
    try {
      const res = await this.file(path, { method: 'PUT', body, keepalive })
      if (!res.ok) throw await apiError(res, `write ${path}`)
    } finally {
      if (keepalive) keepaliveInFlight -= size
    }
  }

  writeText(path: string, content: string): Promise<void> {
    return this.write(path, content)
  }

  writeFile(path: string, bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    return this.write(path, bytes)
  }

  async deleteFile(path: string): Promise<void> {
    const res = await this.file(path, { method: 'DELETE' })
    if (!res.ok) throw await apiError(res, `delete ${path}`)
  }

  /**
   * A file of the archetype package the served folder's src/game.json names
   * (ADR 0051), read-only: the server refuses any other package, and the
   * folder's own file API never reaches node_modules.
   */
  async readPackageFile(packageName: string, path: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const url = `${SERVED_API}/package?name=${encodeURIComponent(packageName)}&path=${encodeURIComponent(path)}`
    const res = await this.fetcher(url, { headers: HEADERS, cache: 'no-store' })
    if (res.status === 404) return null
    if (!res.ok) throw await apiError(res, `read ${packageName}/${path}`)
    return new Uint8Array(await res.arrayBuffer())
  }

  async tree(): Promise<TreeNode[]> {
    const res = await this.fetcher(`${SERVED_API}/tree`, { headers: HEADERS, cache: 'no-store' })
    if (!res.ok) throw await apiError(res, 'list the project')
    const tree = parseTree(await res.json())
    if (tree === null) throw new Error('list the project: the server answered something that is not a tree')
    return tree
  }
}
