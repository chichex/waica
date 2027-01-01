// What tooling reads from a Project's files, in one barrel: the art its build
// bundles and the clips its model files hold.
export { glbClipNames } from './glb-clip-names.js'
export { animationClipNames, boneMapOf, boneMapPairs, GLB_HEAD_BYTES, glbJsonChunk, gltfClipNames, gltfJoints, gltfNodeName, gltfNodeNames, gltfSceneJointNames, gltfSceneJoints, gltfSceneNodeIndices, gltfSceneNodes, pairBones, parseGlbDocument, parseGltfDocument, unsupportedGltfExtensions } from './glb-document.js'
export type { BoneMap, BoneMapPairs, GltfNode } from './glb-clip-names.js'
export { globsArtSubfolders, isBundledArtPath, OUTSIDE_TEXTURE_URL_RE, PROJECT_TEXTURE_FILE_RE, projectTextureHint, resolvesProjectTexture, servedTexturePath, sixteenBitTextureWarning, unbundledArtHint, withArtSubfolders } from './project-art.js'
export type { ProjectTexturePaths } from './project-art.js'
