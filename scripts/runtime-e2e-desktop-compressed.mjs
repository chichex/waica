// Issues #477 and #483, ADR 0076 and ADR 0079: a glb compressed with Draco and
// one with a KTX2 texture in the packaged desktop app, part of the desktop
// smoke. Each decoder has to come through app:// and run in a worker made from
// a blob.
import assert from 'node:assert/strict'
import { cp } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const fixture = (name) => fileURLToPath(new URL(`../packages/engine/fixtures/${name}`, import.meta.url))
const RIG = 'src/art/rig-draco.glb'
const PANEL = 'src/art/panel-uastc.glb'

/** Puts the compressed rig and the panel among the Project's art, before it is exported. */
export async function addCompressedModels(project) {
  for (const src of [RIG, PANEL]) await cp(fixture(path.basename(src)), path.join(project, src))
}

/** Runs in the page: what the game has of each model once it settled. */
async function decodedInPage({ rig, panel }) {
  const { game } = globalThis.__waica
  const load = async (src) => {
    const { root, animations, settled } = game.assets.model(game.registry.resolveAsset(src))
    return { outcome: await settled, root, clips: animations.map((clip) => clip.name) }
  }
  const [shape, textured] = [await load(rig), await load(panel)]
  let vertices = 0
  shape.root.traverse((object) => {
    if (object.isSkinnedMesh) vertices += object.geometry.attributes.position.count
  })
  let map = null
  textured.root.traverse((object) => {
    map = object.material?.map ?? map
  })
  return {
    rig: { outcome: shape.outcome, vertices, clips: shape.clips },
    panel: { outcome: textured.outcome, texture: map && { mimeType: map.userData.mimeType, width: map.image.width, height: map.image.height } },
  }
}

/** The packaged game loads the rig with its shape and its clips, and the panel with its texture, asking no web server for anything. */
export async function assertDecodes(page) {
  const web = []
  page.on('request', (request) => /^(?:http|ws)s?:/.test(request.url()) && web.push(request.url()))
  const decoded = await page.evaluate(decodedInPage, { rig: RIG, panel: PANEL })
  assert.equal(decoded.rig.outcome, 'loaded', 'the packaged game must load a glb compressed with Draco')
  assert.ok(decoded.rig.vertices > 0, `the glb must have its shape; ${JSON.stringify(decoded)}`)
  assert.deepEqual(decoded.rig.clips, ['idle', 'walk', 'jump'])
  assert.deepEqual(decoded.panel, { outcome: 'loaded', texture: { mimeType: 'image/ktx2', width: 32, height: 16 } }, 'the packaged game must load a glb with its KTX2 texture')
  assert.deepEqual(web, [], 'the decoders must ship with the game')
  return decoded
}
