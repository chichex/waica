// Issue #477, ADR 0076: a glb compressed with Draco in the editor, part of the
// editor-3d leg. A project whose main scene holds only the engine's compressed
// rig opens in a page of its own: the editor hands the file to its viewport as
// a blob, and the decoder has to come from the editor itself.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const RIG = new URL('../packages/engine/fixtures/rig-draco.glb', import.meta.url)
const SRC = 'src/art/rig-draco.glb'
const DECODER = /draco_decoder\.wasm/

/** The rig as the scene's Player, the entity openProject waits for. */
const SCENE = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 1, 4], target: [0, 1, 0], fov: 45 },
  entities: [{ name: 'Player', components: [{ type: 'Model', props: { src: SRC } }] }],
}

/** Opens `files` with their main scene, at `scenePath`, replaced by the rig's, and checks that the viewport draws it. */
export async function runCompressedModelFlow({ page, url, files, scenePath, openProject }) {
  const requests = []
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  page.on('request', (request) => requests.push(request.url()))
  await page.goto(url)
  await openProject(page, { ...files, [scenePath]: JSON.stringify(SCENE), [SRC]: { base64: (await readFile(RIG)).toString('base64') } })
  const drawn = await page.evaluate(async () => {
    const game = globalThis.__waicaEditor.viewportGame()
    await game.assets.ready()
    let vertices = 0
    game.find('Player').node.traverse((object) => {
      if (object.isSkinnedMesh) vertices += object.geometry.attributes.position.count
    })
    return { vertices, status: game.assets.status }
  })
  assert.ok(drawn.vertices > 0, `the editor must draw the compressed rig; ${JSON.stringify(drawn)}`)
  assert.equal(drawn.status.failed, 0, `no model may fail to load; ${JSON.stringify(drawn)}`)
  assert.deepEqual(pageErrors, [], 'the editor must raise no page error with a compressed model')
  const decoder = requests.filter((asked) => DECODER.test(asked))
  assert.ok(decoder.length > 0 && decoder.every((asked) => asked.startsWith(url)), `the decoder must come from the editor's own server; ${JSON.stringify(decoder)}`)
  return { ...drawn, decoder }
}
