import { open, readFile, type FileHandle } from 'node:fs/promises'
import { GLB_HEAD_BYTES, glbJsonChunk, gltfNodeName, parseGlbDocument, parseGltfDocument, type GltfNode } from '@waica/engine'
import { objectRecord } from './component-metadata.js'

/** glTF in its two forms (matches MODEL_RE in the editor's use-project-art.ts). */
export const MODEL_FILE_RE = /\.(glb|gltf)$/i

/** Whether a glTF value is an index into one of the document's lists. */
export const isIndex = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0
/** An unchecked glTF value as a list, empty when it is not one. */
export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/**
 * A `.glb`'s JSON chunk read in place — the 20 bytes of headers, then only
 * the chunk the headers announce, never the binary chunk that makes up most
 * of a file (review of PR #168) — or a `.gltf` parsed as JSON; null when the
 * file is absent, unreadable or not what its extension says.
 */
export async function readModelDocument(file: string): Promise<Record<string, unknown> | null> {
  if (/\.glb$/i.test(file)) return readGlbDocument(file)
  try {
    return parseGltfDocument(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

async function readGlbDocument(file: string): Promise<Record<string, unknown> | null> {
  const head = await readGlbHead(file)
  return head && parseGlbDocument(head)
}

/**
 * A `.glb`'s header and JSON chunk, read in place — the 20 bytes of headers,
 * then only the chunk the headers announce, never the binary chunk that makes
 * up most of a file (review of PR #168) — or null when the file is absent,
 * unreadable or not a glb.
 */
export async function readGlbHead(file: string): Promise<Uint8Array | null> {
  let handle: FileHandle
  try {
    handle = await open(file, 'r')
  } catch {
    return null
  }
  try {
    const head = new Uint8Array(GLB_HEAD_BYTES)
    const chunk = (await handle.read(head, 0, head.byteLength, 0)).bytesRead === head.byteLength ? glbJsonChunk(head) : null
    // The announced length is bounded by the file before anything is allocated for it.
    if (!chunk || chunk.start + chunk.length > (await handle.stat()).size) return null
    const bytes = new Uint8Array(chunk.start + chunk.length)
    bytes.set(head)
    if ((await handle.read(bytes, chunk.start, chunk.length, chunk.start)).bytesRead !== chunk.length) return null
    return bytes
  } finally {
    await handle.close()
  }
}

/** The names of a tree's nodes in tree order, each once, as three keeps them. */
export function nodeNames(roots: readonly GltfNode[]): string[] {
  const names = new Set<string>()
  const stack = [...roots].reverse()
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (node.name) names.add(gltfNodeName(node.name))
    for (let i = node.children.length - 1; i >= 0; i -= 1) {
      const child = node.children[i]
      if (child) stack.push(child)
    }
  }
  return [...names]
}

/** GLTFLoader's unique name allocator, shared by scenes, nodes and their attachments. */
function nameAllocator(): (name: unknown) => string {
  const counts = new Map<string, number>()
  return (name) => {
    if (typeof name !== 'string' || !name) return ''
    const sanitized = gltfNodeName(name)
    const count = counts.get(sanitized) ?? 0
    counts.set(sanitized, count + 1)
    return count === 0 ? sanitized : `${sanitized}_${count}`
  }
}

interface BindingWalk {
  readonly nodes: readonly unknown[]
  readonly skins: readonly Record<string, unknown>[]
  readonly seen: Set<number>
  readonly seenSkins: Set<number>
  readonly shallow: (node: number) => void
}

/** Loads nodes depth first, reserving skin joint names after the children of each skinned node. */
function visitBindingNodes(roots: unknown, { nodes, skins, seen, seenSkins, shallow }: BindingWalk): void {
  const stack: (number | { skin: number })[] = listOf(roots).filter(isIndex).reverse()
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (typeof next !== 'number') {
      // GLTFLoader caches each skin dependency, including its shallow joint loads.
      if (seenSkins.has(next.skin)) continue
      seenSkins.add(next.skin)
      for (const joint of listOf(skins[next.skin]?.joints).filter(isIndex)) shallow(joint)
      continue
    }
    if (seen.has(next) || nodes[next] === undefined) continue
    seen.add(next)
    shallow(next)
    const { children, skin } = objectRecord(nodes[next])
    if (isIndex(skin)) stack.push({ skin })
    for (const child of listOf(children).filter(isIndex).reverse()) stack.push(child)
  }
}

/** Reserves node names in GLTFLoader order, before asynchronous mesh construction reserves mesh names. */
export function bindingNames(document: Record<string, unknown>): ReadonlyMap<number, string> {
  const nodes = listOf(document.nodes)
  const skins = listOf(document.skins).map(objectRecord)
  const cameras = listOf(document.cameras).map(objectRecord)
  const names = new Map<number, string>()
  const seenCameras = new Set<number>()
  const seen = new Set<number>()
  const reserve = nameAllocator()
  const shallow = (id: number): void => {
    if (names.has(id) || nodes[id] === undefined) return
    const { name, camera } = objectRecord(nodes[id])
    names.set(id, reserve(name))
    if (isIndex(camera) && !seenCameras.has(camera)) {
      seenCameras.add(camera)
      reserve(cameras[camera]?.name)
    }
  }
  const walk = { nodes, skins, seen, seenSkins: new Set<number>(), shallow }
  for (const scene of listOf(document.scenes).map(objectRecord)) {
    reserve(scene.name)
    visitBindingNodes(scene.nodes, walk)
  }
  for (const animation of listOf(document.animations).map(objectRecord)) {
    const targets = listOf(animation.channels).map((channel) => objectRecord(objectRecord(channel).target).node)
    visitBindingNodes(targets, walk)
  }
  return names
}

/** The document's skins as their joint counts. */
export function skinsOf(document: Record<string, unknown>): Array<{ joints: number }> {
  const skins = Array.isArray(document.skins) ? (document.skins as unknown[]) : []
  return skins.map((skin) => {
    const joints = objectRecord(skin).joints
    return { joints: Array.isArray(joints) ? joints.length : 0 }
  })
}
