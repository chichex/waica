// The scene-restart cases of the asset-prepare leg (issue #410), in the page that
// runtime-e2e-asset-prepare.mjs serves and with its counters: a scene that takes the place of
// another uploads no image and compiles no shader that both use, up to and past the moment
// the engine frees what only the old one used. A full level (a Sprite, an AnimatedSprite, a
// Tilemap and an emitter whose first particle comes half a second in) restarts in every kind
// of 2D scene, batched, once with batching off, and once asked for by name in the middle of a
// Simulation Step, as a game does when its player dies; so do an AnimatedSprite that shows its
// second sheet before the restart and long after it, and a map of Tall Tiles alone with
// batching off. The control unloads the scene by hand first: every counter must see that work.
// Then a scene with one image in common uploads the other one alone and compiles nothing, and
// neither many restarts nor another scene after them leave a texture or a program behind.
import assert from 'node:assert/strict'
import { isGreen, isRed } from './runtime-e2e-asset-sharing.mjs'

/** What showing an image for the first time costs, unless something did it before. */
export const COSTS = ['uploads', 'compiles', 'links']
/** Simulation Steps a scene plays before it counts as settled: past the 60 after which the engine frees what the one before left, and past the emitter's first particle. */
const SETTLE_STEPS = 90
const RESTARTS = 20
/** The images of a full level. */
const LEVEL_IMAGES = 4
/** The most a channel may differ between two looks at one level: its particles have not faded the same. */
const LOOK_TOLERANCE = 8

// The functions down to `playAlone` run in the page, serialized by Playwright: each reads
// only its argument and the globals the init scripts and the page's module set.

/** Before the page's own scripts: `__levels`, the scenes these cases load. */
export function installLevels() {
  const entity = (name, position, component) => ({ name, position, components: [component] })
  const sprite = (texture) => ({ type: 'Sprite', props: { texture, width: 2, height: 2 } })
  globalThis.__levels = {
    /** Where a full level shows its Sprite, its AnimatedSprite, its tile and its particles. */
    places: [{ x: -3, y: 0 }, { x: 3, y: 0 }, { x: 0, y: -3 }, { x: 0, y: 3 }],
    /** An image for each of them, in that order: red, green, red and green. */
    async images() {
      const images = []
      for (const color of ['#ff0000', '#00ff00', '#ff0000', '#00ff00']) images.push(await globalThis.__stage.sheet(color))
      return images
    },
    full([hero, walker, ground, dust], { render, torch }) {
      const entities = [
        entity('Hero', [-3, 0], sprite(hero)),
        entity('Walker', [3, 0], { type: 'AnimatedSprite', props: { texture: walker, width: 2, height: 2 } }),
        entity('Ground', [-1, -4], { type: 'Tilemap', props: { texture: ground, cellSize: 2, cells: [0] } }),
        entity('Dust', [0, 3], { type: 'ParticleEmitter', props: { texture: dust, rate: 2, lifetime: 60, width: 2, height: 2 } }),
      ]
      if (torch) entities.push(entity('Torch', [0, 0], { type: 'Light', props: {} }))
      return { waicaScene: 3, render, entities }
    },
    /** Two Sprites, at the stage's two spots. */
    pair(...images) {
      const { spots } = globalThis.__stage
      return { waicaScene: 3, entities: images.map((image, index) => entity(`Sprite ${index}`, [spots[index], 0], sprite(image))) }
    },
    /** One AnimatedSprite of two sheets, on the first, with a clip for each. */
    walker(first, second) {
      const clips = { first: { frames: [0], fps: 1 }, second: { frames: [1], fps: 1 } }
      const props = { texture: first, width: 2, height: 2, extraSheets: [{ texture: second, cols: 1, rows: 1 }], clips, initialClip: 'first' }
      return { waicaScene: 3, entities: [entity('Walker', [0, 0], { type: 'AnimatedSprite', props })] }
    },
    /** A map of one cell that holds a Tall Tile, and no flat tile, with batching off. */
    tall(texture) {
      const props = { texture, cellSize: 2, cells: [0], tallTiles: [{ tile: 0, height: 1 }] }
      return { waicaScene: 3, render: { batch: false }, entities: [entity('Ground', [-1, -1], { type: 'Tilemap', props })] }
    },
  }
}

/** Before the page's own scripts: `__player`, how these cases load and play a scene. */
export function installPlayer() {
  const registry = () => {
    const { AnimatedSprite, Light, ParticleEmitter, Sprite, StateMachine, Tilemap } = globalThis.__waica
    return { components: { AnimatedSprite, Light, ParticleEmitter, Sprite, StateMachine, Tilemap } }
  }
  globalThis.__player = {
    /** Loads `scene`, in place of the live one if there is any. */
    load: (game, scene) => globalThis.__waica.loadScene(game, scene, registry()),
    /** Asks for `scene` by name inside the next Simulation Step, which swaps it in only after that step, and resolves once it did. */
    loadInStep(game, scene) {
      game.registerSceneCatalog({ scenes: { level: scene }, registry: registry() })
      return new Promise((resolve) => {
        game.events.on('sceneLoaded', resolve)
        const off = game.onUpdate(() => {
          off()
          game.loadSceneByName('level')
        })
      })
    },
    /** Resolves once `steps` Simulation Steps ran and the frame of the last one was drawn: right after that frame, like the stage's drawn(). */
    stepped: (game, steps) => new Promise((resolve, reject) => {
      const late = setTimeout(() => reject(new Error(`${steps} Simulation Steps did not run in 30 s`)), 30_000)
      let left = steps
      const off = game.onUpdate(() => {
        left -= 1
        if (left > 0) return
        clearTimeout(late)
        off()
        resolve()
      })
    }),
    /** A new Game, with every image of `images` loaded, that has played `steps` of `scene`. */
    async open(scene, { images, steps, resolution }) {
      const game = globalThis.__stage.open(resolution)
      await game.assets.preload(images)
      this.load(game, scene)
      await game.ready()
      game.start()
      await this.stepped(game, steps)
      return game
    },
  }
}

/** Restarts a full level, from inside a Simulation Step with `inStep`, and counts the calls from its load until it has settled. */
async function restart({ scene, batch, inStep, steps }) {
  const { __gpuCalls: calls, __stage: stage, __levels: levels, __player: player } = globalThis
  const images = await levels.images()
  const level = levels.full(images, { torch: scene.torch, render: { ...scene.render, batch } })
  const game = await player.open(level, { images, steps, resolution: scene.resolution })
  const particles = () => game.find('Dust').get(globalThis.__waica.ParticleEmitter).active
  const before = stage.colors(game, levels.places)
  calls.take()
  if (inStep) await player.loadInStep(game, level)
  else player.load(game, level)
  await stage.drawn(game)
  const first = particles()
  await player.stepped(game, steps)
  return {
    backend: game.backend, restarted: calls.take(), particles: { first, settled: particles() },
    before, after: stage.colors(game, levels.places),
  }
}

/** The control: unloads a full level by hand, and only then loads it again. */
async function reload({ steps }) {
  const { __gpuCalls: calls, __levels: levels, __player: player } = globalThis
  const images = await levels.images()
  const level = levels.full(images, { render: {} })
  const game = await player.open(level, { images, steps })
  calls.take()
  game.unloadScene()
  const { freed } = calls.take()
  player.load(game, level)
  await player.stepped(game, steps)
  return { backend: game.backend, freed, reloaded: calls.take() }
}

/** Restarts while an AnimatedSprite shows its second sheet, which it shows again only once the new scene has settled. */
async function restartOnSecondSheet({ steps }) {
  const { __gpuCalls: calls, __stage: stage, __levels: levels, __player: player } = globalThis
  const images = [await stage.sheet('#ff0000'), await stage.sheet('#00ff00')]
  const level = levels.walker(...images)
  const game = await player.open(level, { images, steps })
  const look = () => stage.colors(game, [{ x: 0, y: 0 }])[0]
  const showSecond = async () => {
    game.find('Walker').get(globalThis.__waica.AnimatedSprite).play('second')
    await player.stepped(game, 2)
    return look()
  }
  const before = await showSecond()
  calls.take()
  player.load(game, level)
  await player.stepped(game, steps)
  const settled = look()
  const after = await showSecond()
  return { backend: game.backend, restarted: calls.take(), before, settled, after }
}

/** Restarts a map that draws nothing but Tall Tiles, with batching off. */
async function restartTallTiles({ steps }) {
  const { __gpuCalls: calls, __stage: stage, __levels: levels, __player: player } = globalThis
  const images = [await stage.sheet('#ff0000')]
  const level = levels.tall(...images)
  const game = await player.open(level, { images, steps })
  calls.take()
  player.load(game, level)
  await player.stepped(game, steps)
  return { backend: game.backend, restarted: calls.take(), after: stage.colors(game, [{ x: 0, y: 0 }])[0] }
}

/** Goes from a scene of two red images to one that keeps the first and has a green one instead of the second. */
async function change({ steps }) {
  const { __gpuCalls: calls, __stage: stage, __levels: levels, __player: player } = globalThis
  const [shared, old, next] = [await stage.sheet('#ff0000'), await stage.sheet('#ff0000'), await stage.sheet('#00ff00')]
  const game = await player.open(levels.pair(shared, old), { images: [shared, old, next], steps })
  calls.take()
  player.load(game, levels.pair(shared, next))
  await player.stepped(game, steps)
  return { backend: game.backend, changed: calls.take(), colors: stage.colors(game) }
}

/** What is alive on the GPU after one restart of a full level, after `restarts` of them, all but the first and the last cut short after two frames, and in another scene after them. */
async function restartMany({ restarts, steps }) {
  const { __gpuCalls: calls, __stage: stage, __levels: levels, __player: player } = globalThis
  const images = await levels.images()
  const next = await stage.sheet('#00ff00')
  const level = levels.full(images, { render: {} })
  const game = await player.open(level, { images: [...images, next], steps })
  const settle = async (scene) => {
    player.load(game, scene)
    await player.stepped(game, steps)
    return calls.alive()
  }
  const once = await settle(level)
  for (let count = 2; count < restarts; count += 1) {
    player.load(game, level)
    await stage.drawn(game)
    await stage.drawn(game)
  }
  const many = await settle(level)
  return { backend: game.backend, once, many, other: await settle(levels.pair(images[0], next)) }
}

/** What is alive on the GPU in that other scene when nothing was loaded before it. */
async function playAlone({ steps }) {
  const { __gpuCalls: calls, __stage: stage, __levels: levels, __player: player } = globalThis
  const images = [await stage.sheet('#ff0000'), await stage.sheet('#00ff00')]
  const game = await player.open(levels.pair(...images), { images, steps })
  return { backend: game.backend, alone: calls.alive() }
}

/** The restart did none of the work the scene before it had done. */
function assertNoCost(name, { backend, restarted }, detail) {
  assert.equal(backend, 'webgl2', `${name}: the counts are of WebGL2 calls; ${detail}`)
  for (const cost of COSTS) assert.equal(restarted[cost], 0, `${name}: a restart must have no ${cost}; ${detail}`)
}

/** The biggest difference of any channel between two looks at the same places. */
function difference(before, after) {
  return Math.max(...before.flatMap((color, place) => color.map((channel, index) => Math.abs(channel - after[place][index]))))
}

/** A full level restarts at no cost, its late particles included, and looks as it did. */
export function assertRestart(name, result) {
  const { particles, before, after } = result
  const detail = JSON.stringify(result)
  assertNoCost(name, result, detail)
  assert.equal(particles.first, 0, `${name}: the first frame must have no particle, or the case does not cover one that comes late; ${detail}`)
  assert.ok(particles.settled > 0, `${name}: the emitter must have emitted by the end; ${detail}`)
  const [hero, walker, ground, dust] = before
  assert.ok([hero, ground].every(isRed) && [walker, dust].every(isGreen), `${name}: every image must show before the restart; ${detail}`)
  assert.ok(difference(before, after) <= LOOK_TOLERANCE, `${name}: the level must look the same after the restart; ${detail}`)
}

/** An unloadScene() of the game's own frees every image at once, and each counter sees the next load do the work again. */
export function assertReload(result) {
  const detail = JSON.stringify(result)
  assert.equal(result.backend, 'webgl2', `reload: the counts are of WebGL2 calls; ${detail}`)
  assert.equal(result.freed, LEVEL_IMAGES, `reload: unloadScene() must free every image at once; ${detail}`)
  for (const cost of COSTS) assert.ok(result.reloaded[cost] > 0, `reload: a load after unloadScene() must have ${cost}, or the count proves nothing; ${detail}`)
}

/** The second sheet, not shown while the new scene settled, shows again at no cost. */
export function assertSecondSheet(result) {
  const detail = JSON.stringify(result)
  assertNoCost('second sheet', result, detail)
  assert.ok(isGreen(result.before) && isRed(result.settled) && isGreen(result.after), `second sheet: it must show before the restart, not right after it, and again later; ${detail}`)
}

/** A map of Tall Tiles alone restarts at no cost and still shows. */
export function assertTallTiles(result) {
  const detail = JSON.stringify(result)
  assertNoCost('Tall Tiles', result, detail)
  assert.ok(isRed(result.after), `Tall Tiles: the tile must show after the restart; ${detail}`)
}

/** Another scene uploads the one image that is new, compiles nothing, as both draw Sprites alone, and the image it does not show is freed. */
export function assertChange(result) {
  const { changed } = result
  const detail = JSON.stringify(result)
  assert.equal(result.backend, 'webgl2', `another scene: the counts are of WebGL2 calls; ${detail}`)
  assert.equal(changed.uploads, 1, `another scene: only the image that is new must be uploaded; ${detail}`)
  for (const cost of ['compiles', 'links']) assert.equal(changed[cost], 0, `another scene: the shader both scenes use must have no ${cost}; ${detail}`)
  assert.equal(changed.freed, 1, `another scene: the image it does not show must be freed; ${detail}`)
  assert.ok(isRed(result.colors[0]) && isGreen(result.colors[1]), `another scene: both of its images must show; ${detail}`)
}

/** Many restarts hold what one does, and the scene after them what it holds on its own. */
export function assertNothingLeft({ once, many, other, backend }, { alone }) {
  const detail = JSON.stringify({ once, many, other, alone })
  assert.equal(backend, 'webgl2', `many restarts: the counts are of WebGL2 calls; ${detail}`)
  assert.deepEqual(many, once, `many restarts must leave alive what one does; ${detail}`)
  for (const kind of ['textures', 'programs']) {
    assert.ok(once[kind] > alone[kind], `many restarts: the other scene must need fewer ${kind}, or nothing shows that any was freed; ${detail}`)
  }
  assert.deepEqual(other, alone, `another scene after many restarts must leave alive what it needs on its own; ${detail}`)
}

/** Every restart case; `run(fn, argument)` runs a function in a fresh load of the page, and `scenes` are the kinds of 2D scene, a plain one first. */
export async function checkRestarts(run, scenes) {
  const steps = SETTLE_STEPS
  const restarts = {}
  const [plain] = scenes
  const cases = [
    ...scenes.map((scene) => ({ scene, batch: true, inStep: false })),
    { scene: plain, batch: false, inStep: false },
    { scene: plain, batch: true, inStep: true },
  ]
  for (const { scene, batch, inStep } of cases) {
    const name = `${scene.name} with batch ${batch}${inStep ? ', from inside a step' : ''}`
    const result = await run(restart, { scene, batch, inStep, steps })
    assertRestart(name, result)
    restarts[name] = result.restarted
  }
  const reloaded = await run(reload, { steps })
  assertReload(reloaded)
  const secondSheet = await run(restartOnSecondSheet, { steps })
  assertSecondSheet(secondSheet)
  const tallTiles = await run(restartTallTiles, { steps })
  assertTallTiles(tallTiles)
  const changed = await run(change, { steps })
  assertChange(changed)
  const many = await run(restartMany, { restarts: RESTARTS, steps })
  const alone = await run(playAlone, { steps })
  assertNothingLeft(many, alone)
  return { restarts, reloaded, secondSheet: secondSheet.restarted, tallTiles: tallTiles.restarted, changed: changed.changed, alive: { ...many, ...alone } }
}
