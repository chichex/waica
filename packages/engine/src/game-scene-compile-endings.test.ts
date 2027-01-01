// @vitest-environment happy-dom
// How the wait of `game.loadSceneCompiled()` ends (ADR 0089): it always does, and a scene that cannot be compiled ahead
// shows as with loadSceneByName.
import { expect, it, vi, type MockInstance } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import { PointLight } from './components/point-light.js'
import { FrameOcclusion } from './frame-occlusion.js'
import type { Game } from './game.js'
import { registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { fakeRendering, lastFakeRenderer } from './test-renderer.js'
import {
  SCENES, canvasDraws, compiling, failSceneCompile, gameInCave, gameWith, holdCompiles, yardScene,
} from './test-scene-compile.js'
import { renderFrame, stepFrame } from './test-sprite-batches.js'

use3dTestEnvironment()

function watchWarnings(): MockInstance {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  return vi.spyOn(console, 'warn').mockImplementation(() => {})
}

const aheadWarnings = (warn: MockInstance): unknown[] => warn.mock.calls.filter(([message]) => String(message).includes('compile the scene ahead'))

/** The wait ends with the scene shown, one warning said, and the renderer as it was: the next frame draws. */
async function expectShownAsToday(game: Game, warn: MockInstance): Promise<void> {
  await expect(game.loadSceneCompiled('yard')).resolves.toBe(true)
  expect(aheadWarnings(warn)).toHaveLength(1)
  expect(Object.hasOwn(lastFakeRenderer(), 'render')).toBe(false)
  expect(lastFakeRenderer().renderTarget).toBeNull()
  fakeRendering.draws.length = 0
  renderFrame(game)
  expect(canvasDraws()).toBeGreaterThan(0)
}

it('warns of an unknown scene, resolves false and leaves the live one', async () => {
  const { game } = await gameInCave()
  const warn = watchWarnings()

  await expect(game.loadSceneCompiled('nowhere')).resolves.toBe(false)

  expect(warn).toHaveBeenCalledTimes(1)
  expect(game.sceneName).toBe('cave')
  renderFrame(game)
  expect(canvasDraws()).toBe(1)
  game.dispose()
})

it('shows the scene when its compile fails', async () => {
  const { game } = await gameInCave()
  const warn = watchWarnings()
  failSceneCompile(game)

  await expectShownAsToday(game, warn)
  game.dispose()
})

it('shows the scene when a draw ahead of it fails', async () => {
  const { game } = await gameInCave()
  const warn = watchWarnings()
  fakeRendering.onRender = () => {
    if (lastFakeRenderer().renderTarget === null) return
    fakeRendering.onRender = null
    throw new Error('shadow lost')
  }

  await expectShownAsToday(game, warn)
  expect(fakeRendering.onRender).toBeNull()
  game.dispose()
})

/** Each breaks the recorded frame, or what it draws ahead, once. */
const BREAKS: Record<string, (game: Game) => void> = {
  'an onFrame hook': (game) => {
    const off = game.onFrame(() => {
      off()
      throw new Error('hook')
    })
  },
  'the shadows sync': (game) => {
    vi.spyOn(game.shadows, 'sync').mockImplementationOnce(() => {
      throw new Error('shadows')
    })
  },
  'the recorded draw': () => {
    vi.spyOn(lastFakeRenderer(), 'getViewport').mockImplementationOnce(() => {
      throw new Error('viewport')
    })
  },
  'the occlusion': () => {
    vi.spyOn(FrameOcclusion.prototype, 'compute').mockImplementationOnce(() => {
      throw new Error('occlusion')
    })
  },
}

it.each(Object.keys(BREAKS))('shows the scene when %s throws', async (what) => {
  const { game } = await gameInCave({ ...SCENES, yard: yardScene({ post: { ambientOcclusion: {} } }) })
  const warn = watchWarnings()
  BREAKS[what]?.(game)

  await expectShownAsToday(game, warn)
  game.dispose()
})

it('shows the scene when game.ready() rejects, as with a physics module that does not load', async () => {
  const warn = watchWarnings()
  const { game } = await gameWith(SCENES, undefined, { physics: () => Promise.reject(new Error('no chunk')) })

  await expectShownAsToday(game, warn)
  game.dispose()
})

/** Makes the next load throw as it adopts the scene's render block. */
function breakNextLoad(game: Game): void {
  vi.spyOn(game, 'setSceneRender').mockImplementationOnce(() => {
    throw new Error('broken scene')
  })
}

it('rejects with what the load throws, at once and from the next frame', async () => {
  const { game } = await gameWith()
  game.loadSceneByName('flat')
  breakNextLoad(game)
  await expect(game.loadSceneCompiled('yard')).rejects.toThrow('broken scene')

  game.loadSceneByName('flat')
  breakNextLoad(game)
  let queued: Promise<boolean> | null = null
  const off = game.onUpdate(() => {
    off()
    queued = game.loadSceneCompiled('yard')
    queued.catch(() => {})
  })
  stepFrame(game)
  renderFrame(game)
  await expect(queued).rejects.toThrow('broken scene')
  game.dispose()
})

class Redirect extends Component {
  static override componentName = 'Redirect'
  static to: (game: Game) => void = () => {}
  override onReady(): void {
    Redirect.to(this.game)
  }
}

it.each(['loadSceneByName', 'loadSceneCompiled'] as const)('lets a %s from an onReady of the scene being loaded win', async (method) => {
  const scenes = { door: scene3d([{ name: 'Door', components: [{ type: 'Redirect' }] }]), cave: SCENES.cave }
  const { game } = await gameWith(scenes, registryOf({ Redirect, PointLight }))
  const loaded: unknown[] = []
  game.events.on('sceneLoaded', (name) => loaded.push(name))
  let inner: boolean | Promise<boolean> = false
  Redirect.to = (target) => {
    inner = target[method]('cave')
  }

  await expect(game.loadSceneCompiled('door')).resolves.toBe(false)

  await expect(Promise.resolve(inner)).resolves.toBe(true)
  expect(game.sceneName).toBe('cave')
  expect(loaded).toEqual(['cave'])
  game.dispose()
})

it.each(['unloadScene', 'dispose'] as const)('resolves false when an onReady of the scene being loaded calls %s', async (method) => {
  const scenes = { door: scene3d([{ name: 'Door', components: [{ type: 'Redirect' }] }]), cave: SCENES.cave }
  const { game } = await gameWith(scenes, registryOf({ Redirect, PointLight }))
  const loaded: unknown[] = []
  game.events.on('sceneLoaded', (name) => loaded.push(name))
  Redirect.to = (target) => target[method]()

  await expect(game.loadSceneCompiled('door')).resolves.toBe(false)

  expect(loaded).toEqual([])
  expect(game.sceneName).toBeNull()
  if (method === 'unloadScene') game.dispose()
})

it.each(['yard', 'flat'])('resolves true for %s though a sceneLoaded listener throws, and reports it', async (name) => {
  const { game } = await gameWith()
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  game.events.on('sceneLoaded', () => {
    throw new Error('listener')
  })

  await expect(game.loadSceneCompiled(name)).resolves.toBe(true)

  expect(error.mock.calls.filter(([message]) => String(message).includes('sceneLoaded listener'))).toHaveLength(1)
  game.dispose()
})

it.each(['loadSceneByName', 'loadSceneCompiled'] as const)('ends the first wait when %s changes the scene again', async (method) => {
  const { game } = await gameInCave()
  const open = holdCompiles()
  const first = game.loadSceneCompiled('yard')
  await compiling(game)

  const second = game[method]('cave')

  await expect(first).resolves.toBe(false)
  open()
  await expect(Promise.resolve(second)).resolves.toBe(true)
  expect(game.sceneName).toBe('cave')
  fakeRendering.draws.length = 0
  renderFrame(game)
  expect(canvasDraws()).toBe(1)
  game.dispose()
})

it.each(['unloadScene', 'dispose'] as const)('ends the wait with false on %s', async (method) => {
  const { game } = await gameInCave()
  holdCompiles()
  const shown = game.loadSceneCompiled('yard')
  await compiling(game)

  game[method]()

  await expect(shown).resolves.toBe(false)
  if (method === 'dispose') await expect(game.loadSceneCompiled('yard')).resolves.toBe(false)
  else game.dispose()
})

it('resolves false for a queued change that is ignored or dropped before it applies', async () => {
  const { game } = await gameInCave()
  watchWarnings()
  const asked: Promise<boolean>[] = []
  const off = game.onUpdate(() => {
    off()
    asked.push(game.loadSceneCompiled('yard'), game.loadSceneCompiled('flat'))
    game.unloadScene()
  })

  stepFrame(game)

  await expect(Promise.all(asked)).resolves.toEqual([false, false])
  expect(game.sceneName).toBeNull()
  game.dispose()
})
