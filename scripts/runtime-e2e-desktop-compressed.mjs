// Issue #477, ADR 0076: a glb compressed with Draco in the packaged desktop app,
// part of the desktop smoke. The decoder has to come through app:// and run in
// a worker made from a blob.
import assert from 'node:assert/strict'
import { cp } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const FIXTURE = fileURLToPath(new URL('../packages/engine/fixtures/rig-draco.glb', import.meta.url))
const SRC = 'src/art/rig-draco.glb'

/** Puts the compressed rig among the Project's art, before it is exported. */
export const addCompressedRig = (project) => cp(FIXTURE, path.join(project, SRC))

/** The packaged game loads the rig with its shape and its clips, asking no web server for anything. */
export async function assertDecodes(page) {
  const web = []
  page.on('request', (request) => /^(?:http|ws)s?:/.test(request.url()) && web.push(request.url()))
  const decoded = await page.evaluate(async (src) => {
    const { game } = globalThis.__waica
    const { root, animations, settled } = game.assets.model(game.registry.resolveAsset(src))
    const outcome = await settled
    let vertices = 0
    root.traverse((object) => {
      if (object.isSkinnedMesh) vertices += object.geometry.attributes.position.count
    })
    return { outcome, vertices, clips: animations.map((clip) => clip.name) }
  }, SRC)
  assert.equal(decoded.outcome, 'loaded', 'the packaged game must load a glb compressed with Draco')
  assert.ok(decoded.vertices > 0, `the glb must have its shape; ${JSON.stringify(decoded)}`)
  assert.deepEqual(decoded.clips, ['idle', 'walk', 'jump'])
  assert.deepEqual(web, [], 'the decoder must ship with the game')
  return decoded
}
