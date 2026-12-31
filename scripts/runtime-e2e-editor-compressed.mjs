// Issues #477 and #483, ADR 0076 and ADR 0079: a glb compressed with Draco and
// one with a KTX2 texture in the editor, part of the editor-3d leg. A project
// whose main scene holds only the engine's compressed rig and its panel opens
// in a page of its own: the editor hands the files to its viewport as blobs,
// and the decoders have to come from the editor itself.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const fixture = (name) => new URL(`../packages/engine/fixtures/${name}`, import.meta.url)
const MODELS = { 'src/art/rig-draco.glb': fixture('rig-draco.glb'), 'src/art/panel-uastc.glb': fixture('panel-uastc.glb') }
const [RIG, PANEL] = Object.keys(MODELS)
const DECODERS = { draco: /draco_decoder\.wasm/, ktx2: /basis_transcoder\.wasm/ }

/** The rig as the scene's Player, the entity openProject waits for, and the panel beside it. */
const SCENE = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 1, 4], target: [0, 1, 0], fov: 45 },
  entities: [
    { name: 'Player', components: [{ type: 'Model', props: { src: RIG } }] },
    { name: 'Panel', position: [1, 1, 0], components: [{ type: 'Model', props: { src: PANEL } }] },
  ],
}

/** The models as the in-memory project's files. */
async function modelFiles() {
  const files = await Promise.all(Object.entries(MODELS).map(async ([src, file]) => [src, { base64: (await readFile(file)).toString('base64') }]))
  return Object.fromEntries(files)
}

/** Runs in the page: what the viewport draws of each model once its files settled. 1023 is three's RGBAFormat, what a texture has when it was decoded to a plain one. */
async function drawnInPage() {
  const game = globalThis.__waicaEditor.viewportGame()
  await game.assets.ready()
  let vertices = 0
  game.find('Player').node.traverse((object) => {
    if (object.isSkinnedMesh) vertices += object.geometry.attributes.position.count
  })
  let map = null
  game.find('Panel').node.traverse((object) => {
    map = object.material?.map ?? map
  })
  return { vertices, texture: map && { mimeType: map.userData.mimeType, width: map.image.width, height: map.image.height, compressed: map.isCompressedTexture === true && map.format !== 1023 }, status: game.assets.status }
}

/** Opens `files` with their main scene, at `scenePath`, replaced by the one of the two models, and checks that the viewport draws them. */
export async function runCompressedModelFlow({ page, url, files, scenePath, openProject }) {
  const requests = []
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  page.on('request', (request) => requests.push(request.url()))
  await page.goto(url)
  await openProject(page, { ...files, [scenePath]: JSON.stringify(SCENE), ...(await modelFiles()) })
  const drawn = await page.evaluate(drawnInPage)
  assert.ok(drawn.vertices > 0, `the editor must draw the compressed rig; ${JSON.stringify(drawn)}`)
  assert.deepEqual(drawn.texture, { mimeType: 'image/ktx2', width: 32, height: 16, compressed: true }, `the editor must draw the panel with its KTX2 texture; ${JSON.stringify(drawn)}`)
  assert.equal(drawn.status.failed, 0, `no model may fail to load; ${JSON.stringify(drawn)}`)
  assert.deepEqual(pageErrors, [], 'the editor must raise no page error with a compressed model')
  const decoders = Object.fromEntries(Object.entries(DECODERS).map(([name, pattern]) => [name, requests.filter((asked) => pattern.test(asked))]))
  for (const [name, asked] of Object.entries(decoders)) {
    assert.ok(asked.length > 0 && asked.every((each) => each.startsWith(url)), `the ${name} decoder must come from the editor's own server; ${JSON.stringify(asked)}`)
  }
  return { ...drawn, decoders }
}
