// The clip names a glb carries, read from its JSON chunk alone (issue #173
// CA-3): what the editor offers in its clip dropdowns and the MCP validates
// clip references against, without loading the file.
import { gltfClipNames, parseGlbDocument } from './glb-document.js'

// The reader's public names, listed so that a new export there is not public by accident.
export { animationClipNames, boneMapOf, boneMapPairs, GLB_HEAD_BYTES, glbJsonChunk, gltfClipNames, gltfNodeName, gltfNodeNames, gltfSceneNodes, pairBones, parseGlbDocument, parseGltfDocument, unsupportedGltfExtensions } from './glb-document.js'
export type { BoneMap, BoneMapPairs, GltfNode } from './glb-document.js'

/**
 * The names of a glb's animation clips (see `gltfClipNames`). Only the header
 * and the JSON chunk are read, so bytes cut off after the JSON chunk still
 * answer. `[]` for a glb with no animations; null for bytes that are not a glb
 * or a JSON chunk that does not parse.
 */
export function glbClipNames(bytes: Uint8Array): string[] | null {
  const document = parseGlbDocument(bytes)
  return document && gltfClipNames(document)
}
