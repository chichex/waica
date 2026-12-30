import { open, readFile, type FileHandle } from 'node:fs/promises'
import { GLB_HEAD_BYTES, glbJsonChunk, gltfNodeName, parseGlbDocument, parseGltfDocument, type GltfNode } from '@waica/engine'
import { objectRecord } from './component-metadata.js'

/** glTF in its two forms (matches MODEL_RE in the editor's use-project-art.ts). */
export const MODEL_FILE_RE = /\.(glb|gltf)$/i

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
  const walk = (node: GltfNode): void => {
    if (node.name) names.add(gltfNodeName(node.name))
    node.children.forEach(walk)
  }
  roots.forEach(walk)
  return [...names]
}

/** The document's skins as their joint counts. */
export function skinsOf(document: Record<string, unknown>): Array<{ joints: number }> {
  const skins = Array.isArray(document.skins) ? (document.skins as unknown[]) : []
  return skins.map((skin) => {
    const joints = objectRecord(skin).joints
    return { joints: Array.isArray(joints) ? joints.length : 0 }
  })
}
