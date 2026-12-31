// What tooling reads from a Project's files, in one barrel: the art its build
// bundles and the clips its model files hold.
export { boneMapOf, boneMapPairs, GLB_HEAD_BYTES, glbClipNames, glbJsonChunk, gltfClipNames, gltfNodeName, gltfNodeNames, gltfSceneNodes, pairBones, parseGlbDocument, parseGltfDocument, unsupportedGltfExtensions } from './glb-clip-names.js'
export type { BoneMap, BoneMapPairs, GltfNode } from './glb-clip-names.js'
export { globsArtSubfolders, isBundledArtPath, withArtSubfolders } from './project-art.js'
