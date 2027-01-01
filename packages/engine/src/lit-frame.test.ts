// @vitest-environment happy-dom
// What FrameComposer.prepare() compiles (issue #409) and what compile() does with a 3D frame (ADR 0089). How a frame is
// drawn: game-lit-frame.test.ts. The shadow maps of compile(): frame-passes.test.ts.
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { FakeTextureBackend, flush } from './assets/test-helpers.js'
import { Game } from './game.js'
import type { GameResolution } from './game-options.js'
import type { FrameComposer } from './lit-frame.js'
import { loadScene, type SceneRenderJson } from './scene.js'
import { registryOf, scene3d } from './test-game-3d.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import { holdCompiles } from './test-scene-compile.js'
import { meshes, renderFrame, useSpriteBatchTestEnvironment } from './test-sprite-batches.js'
import { defined } from './test-support.js'

useSpriteBatchTestEnvironment()

const SHEET = '/sheet.png'

async function readyGame(resolution?: GameResolution): Promise<Game> {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 640 }, clientHeight: { value: 360 } })
  document.body.append(canvas)
  const game = new Game({ canvas, textures: new FakeTextureBackend(), resolution })
  await game.ready()
  return game
}

const prepare = (game: Game): Promise<void> => game.assets.prepare([SHEET], { pixelArt: true })

/** The MSAA samples of each compile's target, in order; 'canvas' for the canvas. */
function compiledFor(): (number | 'canvas')[] {
  return fakeRendering.compiles.map(({ target }) => (target instanceof THREE.RenderTarget ? target.samples : 'canvas'))
}

it.each([
  { resolution: undefined, targets: ['canvas', 4] },
  { resolution: { width: 320, height: 180 }, targets: ['canvas', 4, 0] },
])('compiles for the canvas, the Post Effects and, only under a fixed resolution, the pixel-perfect frame: $targets', async ({ resolution, targets }) => {
  const game = await readyGame(resolution)

  await prepare(game)

  expect(compiledFor()).toEqual(targets)
  for (const { scene, camera } of fakeRendering.compiles) {
    expect(scene).toBe(game.scene)
    expect(camera).toBe(game.cameraRig.orthographic)
  }
  // One mesh for every target, drawn nowhere and never in the scene.
  expect(new Set(fakeRendering.compiles.map(({ object }) => object)).size).toBe(1)
  expect(fakeRendering.draws).toEqual([])
  expect(meshes(game)).toEqual([])
  expect(lastFakeRenderer().renderTarget).toBeNull()
  game.dispose()
})

it('draws into the same Post Effects target it compiled for', async () => {
  const game = await readyGame()
  await prepare(game)
  game.post.vignette = { intensity: 0.5, radius: 0.5 }
  renderFrame(game)
  expect(fakeRendering.draws[0]?.target).toBe(fakeRendering.compiles[1]?.target)
  game.dispose()
})

it('binds the canvas again as soon as each compile starts, before anything else runs', async () => {
  const game = await readyGame()
  const renderer = lastFakeRenderer()
  const calls: unknown[] = []
  const bind = renderer.setRenderTarget.bind(renderer)
  const compile = renderer.compileAsync.bind(renderer)
  vi.spyOn(renderer, 'setRenderTarget').mockImplementation((target) => {
    calls.push(target)
    bind(target)
  })
  vi.spyOn(renderer, 'compileAsync').mockImplementation((...args) => {
    calls.push('compile')
    return compile(...args)
  })

  await prepare(game)

  const post = fakeRendering.compiles[1]?.target
  // Bound, compiled, back to the canvas; and once more when the compile settles, as three binds its target again.
  expect(calls).toEqual([null, 'compile', null, null, post, 'compile', null, null])
  game.dispose()
})

it('draws a frame to the canvas while a compile for another target is still pending', async () => {
  const game = await readyGame()
  let open = (): void => {}
  fakeRendering.compileGate = new Promise<void>((resolve) => {
    open = resolve
  })
  const prepared = prepare(game)
  await flush()
  // The canvas compile settles; the Post Effects one waits behind a new gate.
  const settleCanvas = open
  fakeRendering.compileGate = new Promise<void>((resolve) => {
    open = resolve
  })
  settleCanvas()
  await flush()
  expect(compiledFor()).toEqual(['canvas', 4])
  expect(lastFakeRenderer().renderTarget).toBe(fakeRendering.compiles[1]?.target)

  renderFrame(game)
  expect(fakeRendering.draws.map((draw) => draw.target)).toEqual([null])

  open()
  await prepared
  expect(lastFakeRenderer().renderTarget).toBeNull()
  game.dispose()
})

it('binds the canvas again when a compile throws, reports it, and still prepares the next image', async () => {
  const game = await readyGame()
  const renderer = lastFakeRenderer()
  const compile = vi.spyOn(renderer, 'compileAsync')
  compile.mockImplementationOnce(() => Promise.resolve())
  compile.mockImplementationOnce(() => {
    throw new Error('shader lost')
  })

  await expect(prepare(game)).rejects.toThrow('shader lost')
  expect(renderer.renderTarget).toBeNull()

  await prepare(game)
  expect(compiledFor()).toEqual(['canvas', 4])
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  game.assets.release([SHEET])
  expect(warn).not.toHaveBeenCalled()
  game.dispose()
})

const frameOf = (game: Game): FrameComposer => (game as unknown as { frame: FrameComposer }).frame

/** A 3D scene drawn once, so the ambient triangle is done, with what the fake saw until then forgotten. */
async function drawnScene(render: SceneRenderJson = {}, resolution?: GameResolution): Promise<Game> {
  const game = await readyGame(resolution)
  loadScene(game, scene3d([], render), registryOf({}))
  renderFrame(game)
  await flush()
  fakeRendering.draws.length = 0
  fakeRendering.compiles.length = 0
  return game
}

/** Which scene went into which target. */
function passOf(scene: unknown, target: unknown): (string | null)[] {
  return [(scene as THREE.Scene).uuid, (target as THREE.RenderTarget | null)?.texture.uuid ?? null]
}

it.each([
  { how: 'straight to the canvas', render: {}, passes: 1 },
  { how: 'through the Post Effects', render: { post: { vignette: { intensity: 0.5, radius: 0.5 } } }, passes: 2 },
  { how: 'in high dynamic range with bloom', render: { post: { hdr: true, bloom: {} } }, passes: 2 },
  { how: 'with depth of field', render: { post: { depthOfField: { focusDistance: 5 } } }, passes: 4 },
])('compiles the passes draw() draws, with their targets and in their order, drawing none on the canvas: $how', async ({ render, passes }) => {
  const game = await drawnScene(render)
  renderFrame(game)
  const drawn = fakeRendering.draws.map(({ scene, target }) => passOf(scene, target))
  fakeRendering.draws.length = 0

  await frameOf(game).compile(() => true)

  expect(drawn).toHaveLength(passes)
  expect(fakeRendering.compiles.map(({ object, target }) => passOf(object, target))).toEqual(drawn)
  expect(fakeRendering.draws.filter(({ target }) => target === null)).toEqual([])
  expect(lastFakeRenderer().renderTarget).toBeNull()
  game.dispose()
})

// The bloom draws its passes from a node of the last quad, which compileAsync leaves out: only a draw of that quad does.
// The two blurs of a depth of field are renders of the frame, compiled as the others.
it.each([
  { how: 'bloom', render: { post: { hdr: true, bloom: {} } }, compiled: 2 },
  { how: 'depth of field', render: { post: { depthOfField: { focusDistance: 5 } } }, compiled: 4 },
])('draws the last quad for real after it compiled every pass, in a task of its own and off the canvas, with $how', async ({ render, compiled }) => {
  const game = await drawnScene(render)
  renderFrame(game)
  const last = defined(fakeRendering.draws.at(-1), 'the quad that goes to the canvas')
  expect(last.target).toBeNull()
  fakeRendering.draws.length = 0
  const events = watchTasks()

  await frameOf(game).compile(() => true)

  expect(events).toEqual([
    ...Array.from({ length: compiled }, () => ({ what: 'compile', sameTask: false })),
    { what: 'target draw', sameTask: false },
  ])
  expect(fakeRendering.draws.map(({ scene }) => scene)).toEqual([last.scene])
  expect(lastFakeRenderer().renderTarget).toBeNull()
  game.dispose()
})

it('clears no letterbox bar while it records the frame', async () => {
  const game = await drawnScene({}, { width: 320, height: 180 })
  const clear = vi.spyOn(lastFakeRenderer(), 'clear')

  await frameOf(game).compile(() => true)

  expect(clear).not.toHaveBeenCalled()
  game.dispose()
})

it('waits for an assets.prepare() under way before it compiles', async () => {
  const game = await drawnScene()
  const open = holdCompiles()
  const prepared = prepare(game)
  await vi.waitFor(() => expect(fakeRendering.compiles).toHaveLength(1))
  const compiled = frameOf(game).compile(() => true)
  for (let turn = 0; turn < 3; turn += 1) await flush()
  expect(fakeRendering.compiles).toHaveLength(1)

  // The fake renderer refuses a compile that starts before the last one settled, as three breaks.
  open()
  await Promise.all([prepared, compiled])

  expect(fakeRendering.compiles.map(({ object }) => object === game.scene)).toEqual([false, false, true])
  game.dispose()
})

const OCCLUDED = { post: { ambientOcclusion: {} } }

/** Every draw and compile from now on, saying whether one came before it in its browser task. */
function watchTasks(): { what: string; sameTask: boolean }[] {
  const events: { what: string; sameTask: boolean }[] = []
  let sameTask = false
  const note = (what: string): void => {
    events.push({ what, sameTask })
    sameTask = true
    setTimeout(() => {
      sameTask = false
    }, 0)
  }
  const renderer = lastFakeRenderer()
  const compile = renderer.compileAsync.bind(renderer)
  fakeRendering.onRender = () => note(renderer.renderTarget === null ? 'canvas draw' : 'target draw')
  vi.spyOn(renderer, 'compileAsync').mockImplementation((...args) => {
    note('compile')
    return compile(...args)
  })
  return events
}

it('draws the occlusion into its own targets before it compiles the scene, each in a task of its own', async () => {
  const game = await drawnScene(OCCLUDED)
  const events = watchTasks()

  await frameOf(game).compile(() => true)

  expect(events).toEqual([
    { what: 'target draw', sameTask: false },
    { what: 'target draw', sameTask: true },
    { what: 'compile', sameTask: false },
  ])
  game.dispose()
})

it.each([{ fails: false }, { fails: true }])('keeps the context of the occlusion until its pass settles (fails: $fails)', async ({ fails }) => {
  const game = await drawnScene(OCCLUDED)
  const renderer = lastFakeRenderer()
  const own = renderer.contextNode
  let settle = (): void => {}
  fakeRendering.compileGate = new Promise<void>((resolve, reject) => {
    settle = () => (fails ? reject(new Error('shader lost')) : resolve())
  })
  const compiled = frameOf(game).compile(() => true).catch(() => 'failed')
  await vi.waitFor(() => expect(fakeRendering.compiles).toHaveLength(1))
  await flush()
  expect('getAO' in renderer.contextNode.value).toBe(true)

  settle()

  await expect(compiled).resolves.toBe(fails ? 'failed' : undefined)
  expect(renderer.contextNode).toBe(own)
  game.dispose()
})

it('keeps a context the game gave the renderer after the Game was made', async () => {
  const game = await drawnScene()
  const renderer = lastFakeRenderer()
  const given = { value: {} }
  renderer.contextNode = given

  renderFrame(game)
  await frameOf(game).compile(() => true)
  renderFrame(game)

  expect(renderer.contextNode).toBe(given)
  game.dispose()
})

it('draws another scene with the renderer\'s own context mid-compile, and starts nothing more of the one that left', async () => {
  const game = await drawnScene({ post: { ambientOcclusion: {}, vignette: { intensity: 0.5, radius: 0.5 } } })
  const renderer = lastFakeRenderer()
  const own = renderer.contextNode
  const open = holdCompiles()
  let live = true
  const compiled = frameOf(game).compile(() => live)
  await vi.waitFor(() => expect(fakeRendering.compiles).toHaveLength(1))

  live = false
  loadScene(game, scene3d([]), registryOf({}))
  const shaded: boolean[] = []
  fakeRendering.onRender = () => shaded.push('getAO' in renderer.contextNode.value)
  renderFrame(game)
  open()
  await compiled

  expect(shaded).toEqual([false])
  expect(fakeRendering.compiles).toHaveLength(1)
  expect(renderer.contextNode).toBe(own)
  game.dispose()
})
