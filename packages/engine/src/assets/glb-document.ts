// The one reader of a glb's header and JSON chunk (issue #212): the engine's
// clip names and the MCP's model validation both go through it. Pure: no Node
// or DOM API beyond TextDecoder, so it runs in the browser, in Node and in a
// worker. It reads no file; a host that wants only the head of one asks
// `glbJsonChunk` how far to read.

/** The 12-byte glb header: magic, version, total length. Neither the version nor the total length is checked. */
const HEADER_BYTES = 12
/** The 8-byte header of a chunk: its length, then its type. */
const CHUNK_HEADER_BYTES = 8
/** 'glTF' and 'JSON', read as little-endian uint32. */
const GLB_MAGIC = 0x46546c67
const JSON_CHUNK = 0x4e4f534a

/** The bytes at the start of a glb that locate its JSON chunk: the header and the first chunk's header. */
export const GLB_HEAD_BYTES = HEADER_BYTES + CHUNK_HEADER_BYTES

/**
 * Where a glb's JSON chunk sits, from its first `GLB_HEAD_BYTES`, or null when
 * they are not a glb whose first chunk is the JSON one. `length` is what the
 * file announces: bound it by the real size before reading or allocating.
 */
export function glbJsonChunk(head: Uint8Array): { start: number; length: number } | null {
  if (head.byteLength < GLB_HEAD_BYTES) return null
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(HEADER_BYTES + 4, true) !== JSON_CHUNK) return null
  return { start: GLB_HEAD_BYTES, length: view.getUint32(HEADER_BYTES, true) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A glTF document's text (a `.gltf` file, or a glb's JSON chunk) when it is a JSON object; null for anything else. */
export function parseGltfDocument(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/**
 * A glb's JSON document, or null when the bytes are not a glb, its JSON chunk
 * is cut short or it does not parse to an object. The bytes behind the chunk
 * are never read, so a file's head up to the chunk's end is enough.
 */
export function parseGlbDocument(bytes: Uint8Array): Record<string, unknown> | null {
  const chunk = glbJsonChunk(bytes)
  if (!chunk || chunk.start + chunk.length > bytes.byteLength) return null
  return parseGltfDocument(new TextDecoder().decode(bytes.subarray(chunk.start, chunk.start + chunk.length)))
}

/** The names of a glTF document's animation clips, in file order, as three's loader names them: an unnamed clip is `animation_<index>`. */
export function gltfClipNames(document: Record<string, unknown>): string[] {
  const animations: unknown[] = Array.isArray(document.animations) ? document.animations : []
  return animations.map((animation, index) => {
    const name = isRecord(animation) ? animation.name : undefined
    return typeof name === 'string' && name ? name : `animation_${index}`
  })
}

/**
 * A glTF node's name as three's loader keeps it (`PropertyBinding.sanitizeNodeName`):
 * whitespace becomes `_` and `[`, `]`, `.`, `:` and `/` are dropped, so the
 * glb's `handslot.r` is three's `handslotr`. What a bone is found by (ADR 0050).
 */
export function gltfNodeName(name: string): string {
  return name.replace(/\s/g, '_').replace(/[[\].:/]/g, '')
}

/** The names of a glTF document's named nodes (bones among them), in file order, as three's loader keeps them (see `gltfNodeName`). */
export function gltfNodeNames(document: Record<string, unknown>): string[] {
  const nodes: unknown[] = Array.isArray(document.nodes) ? document.nodes : []
  return nodes.flatMap((node) => {
    const name = isRecord(node) ? node.name : undefined
    return typeof name === 'string' && name ? [gltfNodeName(name)] : []
  })
}
