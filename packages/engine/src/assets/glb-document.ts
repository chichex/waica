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

/**
 * The glTF extensions the engine reads (ADR 0076): the ones three's
 * `GLTFLoader` resolves. The engine and the MCP both judge a file by this list.
 */
export const SUPPORTED_GLTF_EXTENSIONS: ReadonlySet<string> = new Set([
  'EXT_materials_bump',
  'EXT_mesh_gpu_instancing',
  'EXT_meshopt_compression',
  'EXT_texture_avif',
  'EXT_texture_webp',
  'KHR_draco_mesh_compression',
  'KHR_lights_punctual',
  'KHR_materials_anisotropy',
  'KHR_materials_clearcoat',
  'KHR_materials_diffuse_roughness',
  'KHR_materials_dispersion',
  'KHR_materials_emissive_strength',
  'KHR_materials_ior',
  'KHR_materials_iridescence',
  'KHR_materials_sheen',
  'KHR_materials_specular',
  'KHR_materials_transmission',
  'KHR_materials_unlit',
  'KHR_materials_volume',
  'KHR_mesh_quantization',
  'KHR_meshopt_compression',
  'KHR_texture_basisu',
  'KHR_texture_transform',
])

const namesIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : [])

/** The extensions a glTF document declares, required or not, each once. */
export function gltfExtensions(document: Record<string, unknown>): ReadonlySet<string> {
  return new Set([...namesIn(document.extensionsUsed), ...namesIn(document.extensionsRequired)])
}

/** The extensions a glTF document says it cannot be drawn without, in file order. */
export function requiredGltfExtensions(document: Record<string, unknown>): string[] {
  return namesIn(document.extensionsRequired)
}

/**
 * The extensions a glTF document requires and the engine does not support, in
 * file order: with any, the file does not load. One that is only used is not
 * among them, since the file can be drawn without it.
 */
export function unsupportedGltfExtensions(document: Record<string, unknown>): string[] {
  return requiredGltfExtensions(document).filter((name) => !SUPPORTED_GLTF_EXTENSIONS.has(name))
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
 * The names the clips of an animation file play under (issue #558), given their
 * own `names` and the `as` of its entry in `animationFiles`: `as` when the file
 * has exactly one clip and it is a non-empty text, their own in any other case.
 */
export function animationClipNames(names: readonly string[], as: unknown): string[] {
  return names.length === 1 && typeof as === 'string' && as !== '' ? [as] : [...names]
}

/**
 * A glTF node's name as three's loader keeps it (`PropertyBinding.sanitizeNodeName`):
 * whitespace becomes `_` and `[`, `]`, `.`, `:` and `/` are dropped, so the
 * glb's `handslot.r` is three's `handslotr`. What a bone is found by (ADR 0050).
 */
export function gltfNodeName(name: string): string {
  return name.replace(/\s/g, '_').replace(/[[\].:/]/g, '')
}

/**
 * One entry of a project's `boneMaps` (issue #449): which bone is which between
 * an animation file made for another skeleton and the Model that plays it. It is
 * written once per pair of skeletons, with the names the glbs give their bones.
 */
export interface BoneMap {
  /** The Model's hips: the one bone the clips move in space, and not only turn. */
  hips: string
  /** The Model's bone for each of the file's bones that has another name there; the rest keep matching by their own. */
  bones: Record<string, string>
}

/**
 * The bone map an animation file's `boneMap` stands for: a map by its name in
 * `maps` (a project's `boneMaps`), or the map itself. Undefined when there is
 * no such map or it is not an object, since both arrive as unchecked JSON.
 */
export function boneMapOf(boneMap: unknown, maps: unknown): Readonly<Record<string, unknown>> | undefined {
  if (isRecord(boneMap)) return boneMap
  if (typeof boneMap !== 'string' || !isRecord(maps) || !Object.hasOwn(maps, boneMap)) return undefined
  const map = maps[boneMap]
  return isRecord(map) ? map : undefined
}

/** A bone map as read: every name as three's loader keeps it (see `gltfNodeName`), and `''`, which no bone is called, for one that is not text. */
export interface BoneMapPairs {
  readonly hips: string
  /** Each of the file's bones the map names and the Model's bone it is, in the map's order. */
  readonly bones: readonly { readonly file: string; readonly model: string }[]
}

/** Reads a bone map's content, whatever its JSON holds. */
export function boneMapPairs(map: Readonly<Record<string, unknown>>): BoneMapPairs {
  const nameOf = (value: unknown): string => (typeof value === 'string' ? gltfNodeName(value) : '')
  const bones = isRecord(map.bones) ? Object.entries(map.bones) : []
  return { hips: nameOf(map.hips), bones: bones.map(([file, model]) => ({ file: gltfNodeName(file), model: nameOf(model) })) }
}

/**
 * The file's bone each of the Model's follows, both by name and in the Model's
 * order: the one the map pairs it with, else the one of its own name that the
 * map gives no other. A bone with neither is not there.
 */
export function pairBones({ bones }: BoneMapPairs, model: ReadonlySet<string>, file: ReadonlySet<string>): ReadonlyMap<string, string> {
  const named = new Map(bones.filter((pair) => file.has(pair.file) && model.has(pair.model)).map((pair) => [pair.model, pair.file]))
  const taken = new Set(named.values())
  const pairs = new Map<string, string>()
  for (const name of model) {
    const own = file.has(name) && !taken.has(name) ? name : undefined
    const like = named.get(name) ?? own
    if (like !== undefined) pairs.set(name, like)
  }
  return pairs
}

/** The names of a glTF document's named nodes (bones among them), in file order, as three's loader keeps them (see `gltfNodeName`). */
export function gltfNodeNames(document: Record<string, unknown>): string[] {
  const nodes: unknown[] = Array.isArray(document.nodes) ? document.nodes : []
  return nodes.flatMap((node) => {
    const name = isRecord(node) ? node.name : undefined
    return typeof name === 'string' && name ? [gltfNodeName(name)] : []
  })
}

/** A node of a glTF document's scene tree: its name as the file gives it (`''` for none) and its children, in file order. */
export interface GltfNode {
  readonly name: string
  readonly children: readonly GltfNode[]
}

const indices = (value: unknown): number[] => Array.isArray(value) ? value.filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id >= 0) : []
const nodeName = (node: Record<string, unknown>): string => typeof node.name === 'string' ? node.name : ''

interface SceneVisit {
  readonly id: number
  readonly parent?: number
}

function pushVisits(stack: SceneVisit[], ids: unknown, parent?: number): void {
  for (const id of indices(ids).reverse()) stack.push({ id, parent })
}

/** The loaded scene, visited depth first in file order. Invalid and repeated references are skipped. */
function* sceneVisits(document: Record<string, unknown>): Generator<SceneVisit & { node: Record<string, unknown> }> {
  const nodes: unknown[] = Array.isArray(document.nodes) ? document.nodes : []
  const scenes: unknown[] = Array.isArray(document.scenes) ? document.scenes : []
  const scene = scenes[typeof document.scene === 'number' ? document.scene : 0]
  if (!isRecord(scene)) return
  const stack: SceneVisit[] = []
  const seen = new Set<number>()
  pushVisits(stack, scene.nodes)
  for (let next = stack.pop(); next; next = stack.pop()) {
    const node = nodes[next.id]
    if (!isRecord(node) || seen.has(next.id)) continue
    seen.add(next.id)
    yield { ...next, node }
    pushVisits(stack, node.children, next.id)
  }
}

/** The loaded scene's node indices, in depth-first file order. */
export function* gltfSceneNodeIndices(document: Record<string, unknown>): Generator<number> {
  for (const { id } of sceneVisits(document)) yield id
}

/** The node tree of the loaded scene (the document's `scene`, else the first), for Bone Paths (ADR 0060). */
export function gltfSceneNodes(document: Record<string, unknown>): GltfNode[] {
  const roots: GltfNode[] = []
  const childrenOf = new Map<number, GltfNode[]>()
  for (const { id, parent, node } of sceneVisits(document)) {
    const children: GltfNode[] = []
    childrenOf.set(id, children)
    const siblings = parent === undefined ? roots : childrenOf.get(parent)
    siblings?.push({ name: nodeName(node), children })
  }
  return roots
}

/** The joint identities in skins used by the loaded scene, with their original names and parent chains. */
export function gltfSceneJoints(document: Record<string, unknown>): { id: number; name: string; ancestors: number[] }[] {
  const skins: unknown[] = Array.isArray(document.skins) ? document.skins : []
  const visits = new Map([...sceneVisits(document)].map((visit) => [visit.id, visit]))
  const bound = new Set<number>()
  const seenSkins = new Set<number>()
  for (const { node: { skin: index, mesh } } of visits.values()) {
    if (typeof index !== 'number' || typeof mesh !== 'number' || seenSkins.has(index)) continue
    seenSkins.add(index)
    const skin = skins[index]
    if (isRecord(skin)) for (const joint of indices(skin.joints)) bound.add(joint)
  }
  const parents = new Map([...visits.values()].map(({ id, parent }) => [id, parent]))
  return [...visits.values()].filter(({ id }) => bound.has(id)).map(({ id, node }) => ({
    id,
    name: nodeName(node),
    // Only build a chain for a joint an authored list actually selects.
    get ancestors(): number[] {
      const ancestors: number[] = []
      for (let at = parents.get(id); at !== undefined; at = parents.get(at)) ancestors.push(at)
      return ancestors
    },
  }))
}

/** The joints of the document's skins by node index and original name (empty if unnamed). */
export function gltfJoints(document: Record<string, unknown>): ReadonlyMap<number, string> {
  const nodes: unknown[] = Array.isArray(document.nodes) ? document.nodes : []
  const skins: unknown[] = Array.isArray(document.skins) ? document.skins : []
  const joints = new Map<number, string>()
  for (const skin of skins) {
    if (!isRecord(skin)) continue
    for (const id of indices(skin.joints)) {
      const node = nodes[id]
      if (isRecord(node)) joints.set(id, nodeName(node))
    }
  }
  return joints
}

/** The loaded Model's named joints, as written in glTF and without duplicates. */
export function gltfSceneJointNames(document: Record<string, unknown>): readonly string[] {
  const joints = gltfJoints(document)
  const names = new Set<string>()
  for (const id of gltfSceneNodeIndices(document)) {
    const name = joints.get(id)
    if (name) names.add(name)
  }
  return [...names]
}
