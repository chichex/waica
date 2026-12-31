// The third-person demo without the look it ships with, for the checks that measure its lights pixel by pixel.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SCENE } from './runtime-e2e-third-person-play.mjs'

/**
 * Draws the Project's courtyard plainly from now on: no Post Effects, no flames and the ambient light the pixel
 * thresholds were set under, so they measure the lights and not the bloom around the torches. `shipped` is the
 * Runtime Snapshot of the demo as it ships, which must have what this takes away.
 */
export async function drawPlainly(project, shipped) {
  assert.ok(shipped.post.hdr && shipped.post.bloom, `the demo ships high dynamic range and bloom; ${JSON.stringify(shipped.post)}`)
  const files = [
    [`src/scenes/${SCENE}.scene.json`, (scene) => { scene.render = { ...scene.render, post: undefined, lighting: { ambient: { color: '#b8c8ff', intensity: 0.55 } } } }],
    ['src/tiles/torch.tile.json', (torch) => { delete torch.children }],
  ]
  for (const [name, edit] of files) {
    const file = path.join(project, name)
    const json = JSON.parse(await readFile(file, 'utf8'))
    edit(json)
    await writeFile(file, JSON.stringify(json))
  }
}
