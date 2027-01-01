import gltfLoader from 'three/addons/loaders/GLTFLoader.js?raw'
import { describe, expect, it, vi } from 'vitest'
import * as engine from '../index.js'
import { SUPPORTED_GLTF_EXTENSIONS } from './glb-document.js'

const { GLB_HEAD_BYTES, glbJsonChunk, gltfClipNames, parseGlbDocument, parseGltfDocument } = engine

interface GlbParts {
  magic?: string
  version?: number
  chunkType?: string
  /** The JSON chunk length the header announces, when it should disagree with the bytes. */
  announced?: number
}

/** A glb whose first chunk holds `content`, behind a 12-byte header and an 8-byte chunk header. */
function glbOf(content: string | Uint8Array, parts: GlbParts = {}): Uint8Array {
  const { magic = 'glTF', version = 2, chunkType = 'JSON', announced } = parts
  const body = typeof content === 'string' ? new TextEncoder().encode(content) : content
  const bytes = new Uint8Array(20 + body.length)
  const view = new DataView(bytes.buffer)
  bytes.set(new TextEncoder().encode(magic), 0)
  view.setUint32(4, version, true)
  view.setUint32(8, bytes.length, true)
  view.setUint32(12, announced ?? body.length, true)
  bytes.set(new TextEncoder().encode(chunkType), 16)
  bytes.set(body, 20)
  return bytes
}

const JSON_TEXT = '{"asset":{"version":"2.0"}}'
const DOCUMENT = { asset: { version: '2.0' } }

/** `{"name":"<0xff>"}`: valid JSON around a byte that is not UTF-8. */
const BAD_BYTE_IN_STRING = Uint8Array.from([...new TextEncoder().encode('{"name":"'), 0xff, ...new TextEncoder().encode('"}')])

describe('parseGlbDocument (issue #212)', () => {
  it('reads the JSON chunk, also from a view into a larger buffer', () => {
    const glb = glbOf(JSON_TEXT)
    const padded = new Uint8Array(glb.length + 7)
    padded.set(glb, 7)

    expect(parseGlbDocument(glb)).toEqual(DOCUMENT)
    expect(parseGlbDocument(padded.subarray(7))).toEqual(DOCUMENT)
  })

  it('gives null for a wrong magic', () => {
    expect(parseGlbDocument(glbOf(JSON_TEXT, { magic: 'nope' }))).toBeNull()
  })

  it('does not check the version number: a JSON first chunk is read whatever the header says', () => {
    expect(parseGlbDocument(glbOf(JSON_TEXT, { version: 7 }))).toEqual(DOCUMENT)
  })

  it('gives null for a version 1 glb, whose content format (0) sits where the chunk type does', () => {
    expect(parseGlbDocument(glbOf(JSON_TEXT, { version: 1, chunkType: '\0\0\0\0' }))).toBeNull()
  })

  it('gives null for a JSON chunk length past the end', () => {
    expect(parseGlbDocument(glbOf(JSON_TEXT, { announced: JSON_TEXT.length + 1 }))).toBeNull()
    expect(parseGlbDocument(glbOf(JSON_TEXT, { announced: 0xffffffff }))).toBeNull()
  })

  it('gives null for a missing JSON chunk: no bytes, a bare header, or another chunk first', () => {
    expect(parseGlbDocument(new Uint8Array(0))).toBeNull()
    expect(parseGlbDocument(glbOf(JSON_TEXT).subarray(0, 12))).toBeNull()
    expect(parseGlbDocument(glbOf(JSON_TEXT).subarray(0, 19))).toBeNull()
    expect(parseGlbDocument(glbOf(JSON_TEXT, { chunkType: 'BIN\0' }))).toBeNull()
    expect(parseGlbDocument(glbOf(''))).toBeNull()
  })

  it('gives null for content that is not a JSON object', () => {
    for (const content of ['{ nope', '[1, 2]', '"text"', '3', 'null', `${JSON_TEXT}\0`]) {
      expect(parseGlbDocument(glbOf(content)), content).toBeNull()
    }
  })

  it('gives null for bytes that decode to no JSON, and replaces a non-UTF-8 byte inside a string with U+FFFD', () => {
    expect(parseGlbDocument(glbOf(Uint8Array.from([0xff, 0xfe, 0x00, 0x01])))).toBeNull()
    expect(parseGlbDocument(glbOf(BAD_BYTE_IN_STRING))).toEqual({ name: '�' })
  })
})

describe('glbJsonChunk (issue #212)', () => {
  it('locates the JSON chunk from the first GLB_HEAD_BYTES alone, whatever follows', () => {
    expect(GLB_HEAD_BYTES).toBe(20)
    expect(glbJsonChunk(glbOf(JSON_TEXT).subarray(0, GLB_HEAD_BYTES))).toEqual({ start: 20, length: JSON_TEXT.length })
  })

  it('gives null for fewer bytes, a wrong magic or another first chunk', () => {
    expect(glbJsonChunk(glbOf(JSON_TEXT).subarray(0, GLB_HEAD_BYTES - 1))).toBeNull()
    expect(glbJsonChunk(glbOf(JSON_TEXT, { magic: 'nope' }))).toBeNull()
    expect(glbJsonChunk(glbOf(JSON_TEXT, { chunkType: 'BIN\0' }))).toBeNull()
  })
})

describe('parseGltfDocument and gltfClipNames (issue #212)', () => {
  it('reads a .gltf text that is a JSON object, and gives null for anything else', () => {
    expect(parseGltfDocument(JSON_TEXT)).toEqual(DOCUMENT)
    expect(parseGltfDocument('[1]')).toBeNull()
    expect(parseGltfDocument('{ nope')).toBeNull()
  })

  it('names clips as three does, and tolerates animations of the wrong shape', () => {
    expect(gltfClipNames({ animations: [{ name: 'run' }, {}, null, { name: 3 }] })).toEqual(['run', 'animation_1', 'animation_2', 'animation_3'])
    expect(gltfClipNames({ animations: 'run' })).toEqual([])
    expect(gltfClipNames({})).toEqual([])
  })
})

describe('unsupportedGltfExtensions (issue #477)', () => {
  it('supports what the installed GLTFLoader reads, but the container of glTF 1', () => {
    const table = /^const EXTENSIONS = \{([^}]*)\}/m.exec(gltfLoader)?.[1] ?? ''
    const named = [...table.matchAll(/'(\w+)'/g)].map((match) => match[1])

    expect(named).toContain('KHR_texture_basisu')
    expect([...SUPPORTED_GLTF_EXTENSIONS].sort()).toEqual(named.filter((name) => name !== 'KHR_binary_glTF').sort())
  })

  it('gives the required ones it lacks, in file order, and tolerates a list of the wrong shape', () => {
    const document = { extensionsUsed: ['ACME_moss', 'ACME_fur'], extensionsRequired: ['ACME_fur', 'KHR_draco_mesh_compression', 3, 'KHR_texture_basisu', 'ACME_bark'] }
    expect(engine.unsupportedGltfExtensions(document)).toEqual(['ACME_fur', 'ACME_bark'])
    expect(engine.unsupportedGltfExtensions({ extensionsUsed: ['ACME_moss'] })).toEqual([])
    expect(engine.unsupportedGltfExtensions({ extensionsRequired: 'ACME_moss' })).toEqual([])
  })
})

describe('gltfNodeName and gltfNodeNames (issue #299)', () => {
  it('name a node as three’s loader keeps it, so a bone named in a scene is found', async () => {
    const { PropertyBinding } = await import('three/webgpu')
    for (const name of ['handslot.r', 'mixamorig:RightHand', 'Arm [L]/1', 'upper arm', 'root']) {
      expect(engine.gltfNodeName(name)).toBe(PropertyBinding.sanitizeNodeName(name))
    }
  })

  it('list the named nodes in file order', () => {
    const document = { nodes: [{ name: 'hand.r' }, {}, { name: '' }, { name: 'Rig' }, 'junk'] }
    expect(engine.gltfNodeNames(document)).toEqual(['handr', 'Rig'])
    expect(engine.gltfNodeNames({})).toEqual([])
  })
})

describe('boneMapOf and boneMapPairs (issue #449)', () => {
  const MAP = { hips: 'Hips', bones: { 'upperarm.l': 'mixamorig:LeftArm' } }

  it('take a map by its name or as it is, and nothing that is not an object', () => {
    expect(engine.boneMapOf('library', { library: MAP })).toBe(MAP)
    expect(engine.boneMapOf(MAP, undefined)).toBe(MAP)
    for (const maps of [undefined, null, [], {}, { library: null }, { library: [] }, { library: 'Hips' }]) expect(engine.boneMapOf('library', maps)).toBeUndefined()
    for (const boneMap of [undefined, null, 3, [], 'toString']) expect(engine.boneMapOf(boneMap, { library: MAP })).toBeUndefined()
  })

  it('read the names as three’s loader keeps them, and what is not text as no name', () => {
    expect(engine.boneMapPairs(MAP)).toEqual({ hips: 'Hips', bones: [{ file: 'upperarml', model: 'mixamorigLeftArm' }] })
    expect(engine.boneMapPairs({ bones: { spine: 3 } })).toEqual({ hips: '', bones: [{ file: 'spine', model: '' }] })
    expect(engine.boneMapPairs({ hips: 'Hips', bones: 'spine' })).toEqual({ hips: 'Hips', bones: [] })
  })
})

describe('pairBones (issue #449)', () => {
  it('pairs the bones the map names, then the ones of the same name it gives no other, in the Model’s order', () => {
    const map = engine.boneMapPairs({ hips: 'Hips', bones: { pelvis: 'Hips', chest: 'Spine', gone: 'Head', tail: 'Tail' } })
    const pairs = engine.pairBones(map, new Set(['Hips', 'Spine', 'chest', 'Head', 'hand']), new Set(['pelvis', 'chest', 'Hips', 'hand', 'tail']))

    // The file's chest is the Model's Spine, so the Model's own chest follows none.
    expect([...pairs]).toEqual([['Hips', 'pelvis'], ['Spine', 'chest'], ['hand', 'hand']])
  })
})

describe('gltfSceneJointNames', () => {
  it('offers original joint names in the loaded scene, never auxiliary nodes or joints in another scene', () => {
    const document = {
      scene: 1,
      scenes: [{ nodes: [0] }, { nodes: [1, 2, 3, 4] }],
      nodes: [{ name: 'Other' }, { name: 'Hip.01' }, { name: 'Hip01' }, { name: 'leg.L' }, { name: 'leg.L' }],
      skins: [{ joints: [0, 2, 3, 4] }],
    }
    expect(engine.gltfSceneJointNames(document)).toEqual(['Hip01', 'leg.L'])
    expect([...engine.gltfJoints(document).values()]).toEqual(['Other', 'Hip01', 'leg.L', 'leg.L'])
  })

  it('walks a deep and wide scene once, skipping repeated, cyclic and invalid references', () => {
    const depth = 20_000
    const nodes = Array.from({ length: depth + 1 }, (_, id) => ({ name: `node-${id}`, children: [id + 1] }))
    // Wide enough that pushing all child indices as arguments would exceed the JS argument limit.
    nodes[0] = { name: 'root', children: Array.from({ length: 150_000 }, () => 1) }
    nodes[depth] = { name: 'last', children: [0, depth, -1, 1.25, depth + 1] }
    const document = { scenes: [{ nodes: [0, 0] }], nodes, skins: [{ joints: [depth, 0, 1.5, depth + 1] }] }
    expect(engine.gltfSceneJointNames(document)).toEqual(['root', 'last'])
    expect([...engine.gltfSceneNodeIndices(document)]).toHaveLength(depth + 1)
  })
})

it('reads the joint list of a skin once when multiple meshes use it', () => {
  const readJoints = vi.fn(() => [2])
  const shared = { get joints() { return readJoints() } }
  const document = {
    nodes: [{ mesh: 0, skin: 0 }, { mesh: 1, skin: 0 }, { name: 'Hip', children: [3] }, { name: 'Knee' }, { mesh: 2, skin: 1 }],
    skins: [shared, { joints: [3] }],
    scenes: [{ nodes: [0, 1, 2, 4] }],
  }

  expect(engine.gltfSceneJoints(document)).toEqual([
    { id: 2, name: 'Hip', ancestors: [] }, { id: 3, name: 'Knee', ancestors: [2] },
  ])
  expect(readJoints).toHaveBeenCalledOnce()
})

describe('gltfSceneNodes (issue #361)', () => {
  const leaf = (name: string) => ({ name, children: [] })

  it('gives the tree of the scene three shows, children in file order, unnamed nodes as ""', () => {
    const document = {
      scene: 1,
      scenes: [{ nodes: [0] }, { nodes: [1, 3] }],
      nodes: [{ name: 'Other' }, { name: 'Rig', children: [2, 4] }, { name: 'hand.r' }, {}, { name: 'arm' }],
    }
    expect(engine.gltfSceneNodes(document)).toEqual([{ name: 'Rig', children: [leaf('hand.r'), leaf('arm')] }, leaf('')])
    expect(engine.gltfSceneNodes({ ...document, scene: undefined })).toEqual([leaf('Other')])
  })

  it('keeps a node listed twice or under itself once, and skips what is not a node', () => {
    const document = { scenes: [{ nodes: [0, 0, 7, 'x'] }], nodes: [{ name: 'Loop', children: [0, 1, 1] }, { name: 'Leaf' }] }
    expect(engine.gltfSceneNodes(document)).toEqual([{ name: 'Loop', children: [leaf('Leaf')] }])
    expect(engine.gltfSceneNodes({ nodes: [{ name: 'Orphan' }] })).toEqual([])
  })
})
