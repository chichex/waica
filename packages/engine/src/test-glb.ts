// Test support for the animation file tests (issue #441), excluded from builds:
// small glbs with clips and no mesh, built in the test. It imports nothing, so
// any package's tests can use it.

/** One node's track in a test clip, keyed at its start and its end. */
export interface TestTrack {
  /** The glTF node it moves, by the name the file gives it (`leg.L`). */
  readonly node: string
  readonly path: 'translation' | 'rotation'
  readonly from: readonly number[]
  readonly to: readonly number[]
}

/** One clip of a test glb. */
export interface TestClip {
  readonly name: string
  readonly seconds: number
  readonly tracks: readonly TestTrack[]
}

/** The rotation about x by 60°, and none: what the test clips turn a leg from and to. */
export const TURNED = [0.5, 0, 0, 0.8660254037844386]
export const UPRIGHT = [0, 0, 0, 1]

const FLOAT = 5126

/** A clip that turns each of `nodes` about x, from upright to 60° at its end. */
export function turning(name: string, nodes: readonly string[], seconds = 1): TestClip {
  return { name, seconds, tracks: nodes.map((node) => ({ node, path: 'rotation', from: UPRIGHT, to: TURNED })) }
}

/** The glTF document of `clips` and the floats of its one buffer: a flat scene of the nodes the tracks name. */
function clipsDocument(clips: readonly TestClip[]): { json: object; floats: number[] } {
  const nodes = [...new Set(clips.flatMap((clip) => clip.tracks.map((track) => track.node)))]
  const floats: number[] = []
  const bufferViews: object[] = []
  const accessors: object[] = []
  /** Two keys of `type`, written to the buffer; returns their accessor's index. */
  const twoKeys = (values: readonly number[], type: string): number => {
    bufferViews.push({ buffer: 0, byteOffset: floats.length * 4, byteLength: values.length * 4 })
    floats.push(...values)
    accessors.push({ bufferView: bufferViews.length - 1, componentType: FLOAT, count: 2, type })
    return accessors.length - 1
  }
  const animations = clips.map(({ name, seconds, tracks }) => ({
    name,
    samplers: tracks.map(({ path, from, to }) => ({
      input: twoKeys([0, seconds], 'SCALAR'),
      output: twoKeys([...from, ...to], path === 'rotation' ? 'VEC4' : 'VEC3'),
    })),
    channels: tracks.map(({ node, path }, sampler) => ({ sampler, target: { node: nodes.indexOf(node), path } })),
  }))
  const json = {
    asset: { version: '2.0' },
    scenes: [{ nodes: nodes.map((_, index) => index) }],
    nodes: nodes.map((name) => ({ name })),
    animations,
    accessors,
    bufferViews,
    buffers: [{ byteLength: floats.length * 4 }],
  }
  return { json, floats }
}

/** A glb holding `clips` and nothing to draw: an animation file. */
export function clipsGlb(clips: readonly TestClip[]): ArrayBuffer {
  const { json, floats } = clipsDocument(clips)
  const text = new TextEncoder().encode(JSON.stringify(json))
  const jsonLength = Math.ceil(text.length / 4) * 4
  const buffer = new ArrayBuffer(12 + 8 + jsonLength + 8 + floats.length * 4)
  const view = new DataView(buffer)
  // The header (magic, version, length), then each chunk's length and type before its bytes.
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, buffer.byteLength, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  const bytes = new Uint8Array(buffer)
  bytes.fill(0x20, 20, 20 + jsonLength)
  bytes.set(text, 20)
  view.setUint32(20 + jsonLength, floats.length * 4, true)
  view.setUint32(24 + jsonLength, 0x004e4942, true)
  floats.forEach((value, index) => view.setFloat32(28 + jsonLength + index * 4, value, true))
  return buffer
}
