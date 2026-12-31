import { describe, expect, it } from 'vitest'
import { captureRenderer, countDraws, countPrograms, syncGpu, type BenchRenderer } from './draw-counter.ts'

/** A renderer as the bench sees it: three's per-frame info and the backend init() settled on. */
function fakeRenderer(backend: object): BenchRenderer & { draw(): void } {
  const info = { render: { drawCalls: 0, triangles: 0 } }
  return {
    info,
    backend,
    draw: () => {
      info.render.drawCalls += 1
      info.render.triangles += 12
    },
  }
}

describe('captureRenderer', () => {
  it('remembers the renderer whose init() ran, and still runs the original init', async () => {
    const inits: unknown[] = []
    class Renderer {
      init(): Promise<this> {
        inits.push(this)
        return Promise.resolve(this)
      }
    }
    const capture = captureRenderer(Renderer.prototype)
    expect(capture.current).toBeNull()

    const renderer = new Renderer()
    await renderer.init()

    expect(capture.current).toBe(renderer)
    expect(inits).toEqual([renderer])
    capture.uninstall()
  })

  it('restores the prototype on uninstall', () => {
    class Renderer {
      init(): Promise<void> {
        return Promise.resolve()
      }
    }
    const original = Object.getOwnPropertyDescriptor(Renderer.prototype, 'init')
    const capture = captureRenderer(Renderer.prototype)
    capture.uninstall()

    expect(Object.getOwnPropertyDescriptor(Renderer.prototype, 'init')).toEqual(original)
  })
})

describe('countDraws', () => {
  it("counts the draw calls and the triangles renderer.info records while the frame runs, whatever it held before", () => {
    const renderer = fakeRenderer({})
    renderer.draw()

    const drawn = countDraws(renderer, () => {
      renderer.draw()
      renderer.draw()
    })

    expect(drawn).toEqual({ drawCalls: 2, triangles: 24 })
  })
})

describe('countPrograms', () => {
  it('counts a program that three frees and builds again, which leaves as many as it held', () => {
    class Info {
      render = { drawCalls: 0, triangles: 0 }
      memory = { programs: 0 }
      createProgram(): void {
        this.memory.programs += 1
      }
      destroyProgram(): void {
        this.memory.programs -= 1
      }
    }
    const info = new Info()
    info.createProgram()
    const built = countPrograms({ info, backend: {} })
    expect(built()).toBe(0)

    info.destroyProgram()
    info.createProgram()

    expect(info.memory.programs).toBe(1)
    expect(built()).toBe(1)
  })

  it('fails on a renderer that does not tell, instead of reporting no program', () => {
    expect(() => countPrograms(fakeRenderer({}))).toThrow(/createProgram\(\) is unavailable/)
  })
})

describe('syncGpu', () => {
  it('waits for the WebGPU queue to finish the work submitted so far', async () => {
    let done = false
    const device = {
      queue: {
        onSubmittedWorkDone: () =>
          new Promise<void>((resolve) => {
            setTimeout(() => {
              done = true
              resolve()
            }, 0)
          }),
      },
    }

    await syncGpu(fakeRenderer({ device }), 'webgpu')

    expect(done).toBe(true)
  })

  it('drains the WebGL2 pipeline with one 1x1 readPixels on the renderer context', async () => {
    const reads: unknown[][] = []
    const gl = { RGBA: 6408, UNSIGNED_BYTE: 5121, readPixels: (...args: unknown[]) => reads.push(args) }

    await syncGpu(fakeRenderer({ gl }), 'webgl2')

    expect(reads).toHaveLength(1)
    expect(reads[0]?.slice(0, 6)).toEqual([0, 0, 1, 1, 6408, 5121])
  })

  it('fails on a backend it cannot sync, instead of timing an unsynced frame', async () => {
    await expect(syncGpu(fakeRenderer({}), 'webgpu')).rejects.toThrow(/GPU sync/)
    // The Game's backend decides, not a guess from the renderer's internals (review #7).
    await expect(syncGpu(fakeRenderer({ gl: { RGBA: 1, UNSIGNED_BYTE: 1, readPixels: () => {} } }), 'webgpu')).rejects.toThrow(/GPU sync/)
  })
})
