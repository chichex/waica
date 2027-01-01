// @vitest-environment happy-dom
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) =>
    (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(
      await importOriginal<Record<string, unknown>>(),
    ),
)

import { Animator } from '@waica/engine'
import { serveRig } from '../../../engine/src/test-rig'
import { defined } from '../../../engine/src/test-support'
import { liveLoop, mountStage } from './test-prefab-stage-3d'
import { installViewportHost, removeViewportHost } from './test-viewport'

beforeEach(() => {
  installViewportHost()
  serveRig()
})
afterEach(removeViewportHost)

describe('the previews on the 3D Prefab Stage (issue #297)', () => {
  it("previews a blend on the prefab itself, on the stage's live Animator", async () => {
    const { mounted, game } = await mountStage('characters/hero', (live) => live.find('hero')?.get(Animator)?.inspectState().loaded === true)

    expect(mounted.handle().previewBlend({ entity: 'hero', blend: 'Move', param: 'speed', value: 1 })).toBeNull()
    // The preview steps by the real time between frames: 16 ms each, past the 0.15 s fade from idle.
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    for (let frame = 0; frame < 12; frame += 1) {
      clock += 16
      act(() => defined(liveLoop(), 'the live loop')(clock))
    }

    expect(defined(game.find('hero')?.get(Animator)).inspectState()).toMatchObject({ current: 'Move', weights: { walk: 1 } })
    expect(game.simulate).toBe(false)
  })

  it('previews a clip of the file on the prefab, with no parameter, starting a finished one-shot again', async () => {
    const { mounted, game } = await mountStage('characters/hero', (live) => live.find('hero')?.get(Animator)?.inspectState().loaded === true)
    const animator = defined(game.find('hero')?.get(Animator))

    expect(mounted.handle().previewBlend({ entity: 'hero', blend: 'jump' })).toBeNull()
    expect(mounted.handle().previewBlend({ entity: 'hero', blend: 'nope' })).toBe('not-built')
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    const progress: number[] = []
    for (let frame = 0; frame < 40; frame += 1) {
      clock += 100
      act(() => defined(liveLoop(), 'the live loop')(clock))
      progress.push(animator.clipProgress)
    }

    expect(animator.current).toBe('jump')
    // The one-shot ran to its end, held it for that frame, and started over.
    expect(progress).toContain(1)
    expect(progress.some((value, index) => index > 0 && value < (progress[index - 1] ?? 0))).toBe(true)
    expect(game.simulate).toBe(false)
  })
})
