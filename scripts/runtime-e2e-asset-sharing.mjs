// The sharing cases of the asset-prepare leg (issue #428), in the page that
// runtime-e2e-asset-prepare.mjs serves and with its counters: what shows an image with one
// `pixelArt` draws one GPU texture, all but a batched circle. An image already loaded is uploaded exactly once
// however many emitters, sprites or tilemaps show it at once, and not at all beside a Sprite
// that shows it. A prepared one costs no emitter an upload, not even once the one before it
// is gone. And two AnimatedSprites with batching off show each its own frame of that one
// texture.
import assert from 'node:assert/strict'

/**
 * What shows an image: its default `pixelArt`, the scene's `render.batch`, and the uploads of showing it again once all
 * of it is gone. The texture went with it, except that of batched sprites, whose batch waits for the end of its scene.
 */
const SHARERS = [
  { show: 'emitters', pixelArt: false, batch: true, again: 1 },
  { show: 'sprites', pixelArt: false, batch: false, again: 1 },
  { show: 'sprites', pixelArt: false, batch: true, again: 0 },
  { show: 'tilemap', pixelArt: true, batch: true, again: 1 },
]

// The functions down to `showFramesApart` run in the page, serialized by Playwright: each
// reads only its argument and the globals the init scripts and the page's module set.

/** Before the page's own scripts: `__sharers`, what shows `sheet` at the stage's two spots; the plural ones and `tilemap` return their entities. */
export function installSharers() {
  const at = (game, x, y = 0) => {
    const entity = game.spawn('Sharer')
    entity.position.x = x
    entity.position.y = y
    return entity
  }
  /** A default emitter with one particle, which lives long enough not to have faded when the frame is read. */
  const emitter = (game, sheet, spot) => {
    const entity = at(game, globalThis.__stage.spots[spot])
    entity.add(globalThis.__waica.ParticleEmitter, { texture: sheet, lifetime: 60 }).emit(1)
    return entity
  }
  const sprite = (game, sheet, spot) => {
    const entity = at(game, globalThis.__stage.spots[spot])
    entity.add(globalThis.__waica.Sprite, { texture: sheet })
    return entity
  }
  globalThis.__sharers = {
    emitter,
    emitters: (game, sheet) => [0, 1, 0].map((spot) => emitter(game, sheet, spot)),
    sprites: (game, sheet) => Array.from({ length: 20 }, (_, index) => sprite(game, sheet, index % 2)),
    /** One cell over both spots. */
    tilemap(game, sheet) {
      const entity = at(game, -4, -4)
      entity.add(globalThis.__waica.Tilemap, { texture: sheet, mapWidth: 1, mapHeight: 1, cellSize: 8, cells: [0] })
      return [entity]
    },
  }
}

/** Shows a loaded image, `beside` a Sprite that shows it or not, and again once all of that is gone, counting the uploads of each first frame. */
async function share({ sharer: { show, pixelArt, batch }, beside, frames }) {
  const { __gpuCalls: calls, __stage: stage, __cast: cast, __sharers: sharers } = globalThis
  const game = stage.open()
  const sheet = await stage.sheet()
  await game.assets.preload([sheet])
  await cast.show(game, { render: { batch }, frames })
  if (beside) {
    const entity = game.spawn('Beside')
    entity.position.y = 3
    entity.add(globalThis.__waica.Sprite, { texture: sheet, pixelArt })
  }
  await stage.drawn(game)
  const showOnce = async () => {
    calls.take()
    const entities = sharers[show](game, sheet)
    await stage.drawn(game)
    const seen = { uploads: calls.take().uploads, colors: stage.colors(game) }
    for (const entity of entities) entity.destroy()
    await stage.drawn(game)
    return seen
  }
  const appeared = await showOnce()
  return { backend: game.backend, appeared, again: await showOnce() }
}

/** Prepares an image and shows it on two default emitters, the second once the first is gone, counting every upload since it was ready. */
async function emitPrepared({ frames }) {
  const { __gpuCalls: calls, __stage: stage, __cast: cast, __sharers: sharers } = globalThis
  const game = stage.open()
  const sheet = await stage.sheet()
  await cast.show(game, { render: {}, frames })
  await game.assets.prepare([sheet], { pixelArt: false })
  calls.take()
  const hits = []
  for (const spot of [0, 1]) {
    const entity = sharers.emitter(game, sheet, spot)
    await stage.drawn(game)
    hits.push(stage.colors(game)[spot])
    entity.destroy()
    await stage.drawn(game)
  }
  return { backend: game.backend, uploads: calls.take().uploads, hits }
}

/** Two AnimatedSprites with batching off on a sheet of a red and a green frame, each on its own, counting the uploads until both show it. */
async function showFramesApart({ frames }) {
  const { __gpuCalls: calls, __stage: stage, __cast: cast } = globalThis
  const game = stage.open()
  const sheet = await stage.sheet('#ff0000', '#00ff00')
  await game.assets.preload([sheet])
  await cast.show(game, { render: { batch: false }, frames })
  calls.take()
  for (const [frame, x] of stage.spots.entries()) {
    const entity = game.spawn(`Frame ${frame}`)
    entity.position.x = x
    const clips = { stand: { frames: [frame], fps: 1 } }
    entity.add(globalThis.__waica.AnimatedSprite, { texture: sheet, cols: 2, rows: 1, width: 2, height: 2, clips, initialClip: 'stand' })
  }
  // A clip shows its frame in a Simulation Step, which not every drawn frame runs.
  for (let drawn = 0; drawn < frames; drawn += 1) await stage.drawn(game)
  return { backend: game.backend, uploads: calls.take().uploads, colors: stage.colors(game) }
}

/** A sheet's red, dimmed or not by the scene's light; the background and the untextured sprite are blue. */
export function isRed([r, g, b]) {
  return r > 60 && r > 2 * g && r > 2 * b
}

/** The green of a second sheet, or of a sheet's second frame. */
export function isGreen([r, g, b]) {
  return g > 60 && g > 2 * r && g > 2 * b
}

/** One sharer: its image goes up once for all of it, and not at all while something else shows it. */
export function assertSharing({ show, batch, again }, { alone, beside }) {
  const name = `${show} with batch ${batch}`
  const detail = JSON.stringify({ alone, beside })
  assert.equal(alone.appeared.uploads, 1, `${name}: an image that nothing shows yet must be uploaded exactly once; ${detail}`)
  assert.equal(alone.again.uploads, again, `${name}: showing it again once all of it is gone must take ${again} uploads; ${detail}`)
  assert.equal(beside.appeared.uploads, 0, `${name}: an image that a Sprite already shows must not be uploaded; ${detail}`)
  assert.equal(beside.again.uploads, 0, `${name}: the Sprite must keep the texture when the rest is gone; ${detail}`)
  for (const run of [alone, beside]) {
    assert.equal(run.backend, 'webgl2', `${name}: the counts are of WebGL2 calls; ${detail}`)
    for (const seen of [run.appeared, run.again]) assert.ok(seen.colors.every(isRed), `${name}: the image must show in the counted frame; ${detail}`)
  }
}

/** A prepared image shows on one emitter after another with no upload. */
export function assertPreparedEmitters(result) {
  const detail = JSON.stringify(result)
  assert.equal(result.backend, 'webgl2', `prepared emitters: the counts are of WebGL2 calls; ${detail}`)
  assert.equal(result.uploads, 0, `prepared emitters: no hit may upload the image; ${detail}`)
  assert.ok(result.hits.length === 2 && result.hits.every(isRed), `prepared emitters: the image must show on both hits; ${detail}`)
}

/** Each sprite shows its own frame of a sheet that was uploaded once. */
export function assertFramesApart(result) {
  const detail = JSON.stringify(result)
  assert.equal(result.backend, 'webgl2', `frames apart: the counts are of WebGL2 calls; ${detail}`)
  assert.equal(result.uploads, 1, `frames apart: the sheet must be uploaded exactly once; ${detail}`)
  assert.ok(isRed(result.colors[0]) && isGreen(result.colors[1]), `frames apart: each sprite must show its own frame; ${detail}`)
}

/** Every sharing case; `run(fn, argument)` runs a function in a fresh load of the page. */
export async function checkSharing(run, frames) {
  const sharers = []
  for (const sharer of SHARERS) {
    const alone = await run(share, { sharer, beside: false, frames })
    const beside = await run(share, { sharer, beside: true, frames })
    assertSharing(sharer, { alone, beside })
    const uploads = ({ appeared, again }) => ({ appeared: appeared.uploads, again: again.uploads })
    sharers.push({ show: sharer.show, batch: sharer.batch, alone: uploads(alone), beside: uploads(beside) })
  }
  const preparedEmitters = await run(emitPrepared, { frames })
  assertPreparedEmitters(preparedEmitters)
  const framesApart = await run(showFramesApart, { frames })
  assertFramesApart(framesApart)
  return { sharers, preparedEmitters, framesApart }
}
