// @vitest-environment happy-dom
// `game.loadSceneCompiled()` (ADR 0089): what goes on and what stands still while a scene waits to be shown, and what is
// compiled. How each wait ends: game-scene-compile-endings.test.ts.
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { flush } from './assets/test-helpers.js'
import { Component } from './component.js'
import { Model } from './components/model.js'
import { PointLight } from './components/point-light.js'
import type { Game } from './game.js'
import type { SceneRegistry } from './scene.js'
import { registryOf, runtimeBridgeOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { lastFakeRenderer, fakeRendering } from './test-renderer.js'
import {
  CAVE, canvasDraws, compiling, gameInCave, gameWith, holdCompiles, namedMesh, sceneCompiles, yardScene,
} from './test-scene-compile.js'
import { renderFrame, stepFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

const seen = { ready: 0, updates: 0, frames: 0 }

class Probe extends Component {
  static override componentName = 'Probe'
  override onReady(): void {
    seen.ready += 1
    this.game.ui.define('tag', '<b>tag</b>')
    this.game.ui.attach('tag', this.entity)
  }
  override onUpdate(): void {
    seen.updates += 1
  }
  override onFrame(): void {
    seen.frames += 1
  }
}

const PROBED = { yard: scene3d([{ name: 'Probe', components: [{ type: 'Probe' }] }]), cave: CAVE }
const PROBES = registryOf({ Probe, PointLight })

/** A probed scene that waits, its compile held, with the counters back at zero. */
async function waitingProbe(): Promise<{ game: Game; shown: Promise<boolean>; open: () => void; loaded: string[] }> {
  Object.assign(seen, { ready: 0, updates: 0, frames: 0 })
  const { game } = await gameInCave(PROBED, PROBES)
  const loaded: string[] = []
  game.events.on('sceneLoaded', (name) => loaded.push(String(name)))
  const open = holdCompiles()
  const shown = game.loadSceneCompiled('yard')
  await compiling(game)
  return { game, shown, open, loaded }
}

it('neither draws nor simulates the scene until it is ready, then does, with each component started once', async () => {
  const { game, shown, open, loaded } = await waitingProbe()
  const physics = vi.spyOn(game.physics, 'step')
  const now = game.time.now
  Object.assign(seen, { updates: 0, frames: 0 })

  for (let frame = 0; frame < 3; frame += 1) stepFrame(game)
  renderFrame(game)

  expect(loaded).toEqual(['yard'])
  expect([canvasDraws(), seen.updates, seen.frames, physics.mock.calls.length, game.time.now]).toEqual([0, 0, 0, 0, now])
  open()
  await expect(shown).resolves.toBe(true)
  stepFrame(game)
  expect(canvasDraws()).toBeGreaterThan(0)
  expect([seen.ready, seen.updates]).toEqual([1, 1])
  game.dispose()
})

it('lets the fade, the audio and the Anchored Pieces go on while it waits', async () => {
  const { game, shown, open } = await waitingProbe()
  const active = vi.spyOn(game.audio, 'setActive')
  game.cameraEffects.fade({ to: 'black', seconds: 1 })

  for (let frame = 0; frame < 3; frame += 1) stepFrame(game)

  expect(game.cameraEffects.state.fade.opacity).toBeCloseTo(3 / 60)
  expect(active.mock.calls).toEqual([[true], [true], [true]])
  const piece = defined([...document.querySelectorAll('div')].find((element) => element.shadowRoot), 'the Anchored Piece')
  expect(piece.style.left).toMatch(/px$/)
  open()
  await shown
  game.dispose()
})

it('keeps what the mouse and the keys did during the wait out of the first step of the scene', async () => {
  const { game } = await gameInCave(undefined, undefined, { bindings: { jump: ['Space'] } })
  const steps: unknown[] = []
  const open = holdCompiles()
  const shown = game.loadSceneCompiled('yard')
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }))
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }))
  game.input.injectLook(5, 7)
  stepFrame(game)
  open()
  await shown
  game.onUpdate(() => steps.push([game.input.justPressed('jump'), game.input.mouseMovement()]))

  stepFrame(game)

  expect(steps).toEqual([[false, { x: 0, y: 0 }]])
  game.dispose()
})

/** A press of the primary button in the middle of the canvas, as the browser reports a click and a tap. */
function pressCanvas(): void {
  lastFakeRenderer().domElement.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 320, clientY: 180 }))
}

const BOXED = { yard: scene3d([{ name: 'Crate', components: [{ type: 'Model', props: { shape: 'box' } }] }]), cave: CAVE }

it.each([
  { when: 'with a step after it', steps: 1 },
  { when: 'after the last step of the wait', steps: 0 },
])('keeps a click made during the wait out of the first step of the scene, $when', async ({ steps }) => {
  const { game } = await gameInCave(BOXED, registryOf({ Model, PointLight }))
  const open = holdCompiles()
  const shown = game.loadSceneCompiled('yard')
  await compiling(game)
  pressCanvas()
  for (let step = 0; step < steps; step += 1) stepFrame(game)
  open()
  await shown
  const picks: unknown[] = []
  const off = game.onUpdate(() => picks.push(game.pointer.takePending()))

  stepFrame(game)
  expect(picks).toEqual([null])

  // The same press, with the scene on screen, is picked.
  pressCanvas()
  stepFrame(game)
  expect(picks[1]).not.toBeNull()
  off()
  game.dispose()
})

it('does not run onUpdate while it waits with simulate = false', async () => {
  const { game } = await gameInCave()
  game.simulate = false
  const update = vi.fn()
  game.onUpdate(update)
  const open = holdCompiles()
  const shown = game.loadSceneCompiled('yard')

  renderFrame(game)
  stepFrame(game)

  expect(update).not.toHaveBeenCalled()
  open()
  await shown
  renderFrame(game)
  expect(update).toHaveBeenCalledTimes(1)
  game.dispose()
})

it('draws nothing while it waits with the Runtime Bridge paused, and a step moves the fade', async () => {
  const { game } = await gameInCave()
  const bridge = runtimeBridgeOf(game)
  const open = holdCompiles()
  const shown = game.loadSceneCompiled('yard')
  await compiling(game)
  fakeRendering.draws.length = 0
  game.cameraEffects.fade({ to: 'black', seconds: 1 })

  bridge.control({ operation: 'step', frames: 3 })

  expect(canvasDraws()).toBe(0)
  expect(game.cameraEffects.state.fade.opacity).toBeCloseTo(3 / 60)
  open()
  await shown
  game.dispose()
})

class Crate extends Component {
  static override componentName = 'Crate'
  override onReady(): void {
    this.entity.node.add(namedMesh('crate'))
  }
}

class Dresser extends Component {
  static override componentName = 'Dresser'
  override onReady(): void {
    this.entity.node.add(namedMesh('dressed'))
    this.game.spawnPrefab('objects/crate')
  }
}

const DRESSED: SceneRegistry = {
  ...registryOf({ Model, Dresser, Crate }),
  prefabs: { 'objects/crate': { waicaPrefab: 1, type: 'object', components: [{ type: 'Crate' }] } },
}
const DRESSING = {
  yard: scene3d([
    { name: 'Knight', components: [{ type: 'Model', props: { src: 'waica:knight.glb' } }] },
    { name: 'Dresser', components: [{ type: 'Dresser' }] },
  ]),
}

/** The names of the meshes of the scene that each of its compiles had with the culling off. */
function watchUnculled(game: Game): string[][] {
  const renderer = lastFakeRenderer()
  const compile = renderer.compileAsync.bind(renderer)
  const compiled: string[][] = []
  vi.spyOn(renderer, 'compileAsync').mockImplementation((object, camera, scene) => {
    if (object === game.scene) {
      const names: string[] = []
      game.scene.traverse((child) => {
        if (child.name && !child.frustumCulled) names.push(child.name)
      })
      compiled.push(names)
    }
    return compile(object, camera, scene)
  })
  return compiled
}

it('compiles once the assets are ready, with what components made and what the game put in by hand, out of view too', async () => {
  const { game, models } = await gameWith(DRESSING, DRESSED)
  const compiled = watchUnculled(game)
  models.hold('/assets/knight.glb')
  const shown = game.loadSceneCompiled('yard')
  const far = namedMesh('by hand')
  far.position.x = 1000
  game.scene.add(far)
  for (let turn = 0; turn < 5; turn += 1) await flush()
  expect(compiled).toEqual([])

  models.release('/assets/knight.glb')
  await expect(shown).resolves.toBe(true)

  expect(compiled[0]).toEqual(expect.arrayContaining(['dressed', 'crate', 'by hand', 'mesh:/assets/knight.glb']))
  expect(far.frustumCulled).toBe(true)
  game.dispose()
})

/** What the first 3D scene of a Game does, in order, with the shadows' sync and the compile of the ambient triangle. */
async function firstSceneOrder(load: (game: Game) => unknown): Promise<string[]> {
  const { game } = await gameWith({ yard: yardScene() })
  const order: string[] = []
  const renderer = lastFakeRenderer()
  const compile = renderer.compileAsync.bind(renderer)
  vi.spyOn(renderer, 'compileAsync').mockImplementation((object, camera, scene) => {
    order.push(object === game.scene ? 'scene' : 'triangle')
    return compile(object, camera, scene)
  })
  const sync = game.shadows.sync.bind(game.shadows)
  vi.spyOn(game.shadows, 'sync').mockImplementation((target) => {
    order.push('shadows')
    sync(target)
  })
  await load(game)
  game.dispose()
  return order
}

it('compiles the ambient triangle before the shadows in the first 3D scene, as loadSceneByName does, with no loop started', async () => {
  const plain = await firstSceneOrder((game) => {
    game.loadSceneByName('yard')
    renderFrame(game)
  })
  const compiled = await firstSceneOrder((game) => expect(game.loadSceneCompiled('yard')).resolves.toBe(true))

  expect(plain.slice(0, 2)).toEqual(['triangle', 'shadows'])
  expect(compiled.slice(0, 3)).toEqual(['triangle', 'shadows', 'scene'])
})

it('queues a change that an onFrame hook asks for on the recorded frame, as on any frame', async () => {
  const { game } = await gameInCave()
  const open = holdCompiles()
  const shown = game.loadSceneCompiled('yard')
  const off = game.onFrame(() => {
    off()
    game.loadSceneByName('flat')
  })
  await compiling(game)
  expect(game.sceneName).toBe('yard')

  renderFrame(game)

  expect(game.sceneName).toBe('flat')
  await expect(shown).resolves.toBe(false)
  open()
  game.dispose()
})

it('compiles nothing ahead for a 2D scene, which is ready at once', async () => {
  const { game } = await gameWith()

  await expect(game.loadSceneCompiled('flat')).resolves.toBe(true)

  expect(game.sceneName).toBe('flat')
  expect(sceneCompiles(game)).toBe(0)
  game.dispose()
})
