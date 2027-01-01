import * as THREE from 'three/webgpu'
import { expect, it } from 'vitest'
import { copyShadowDepth, type DepthCopyRenderer } from './shadow-renderer.js'

function mapsOf(kind: 'flat' | 'cube'): { from: THREE.RenderTarget; to: THREE.RenderTarget } {
  const map = (): THREE.RenderTarget => {
    const target = kind === 'cube' ? new THREE.CubeRenderTarget(64) : new THREE.RenderTarget(64, 64)
    return Object.assign(target, { depthTexture: kind === 'cube' ? new THREE.CubeDepthTexture(64) : new THREE.DepthTexture(64, 64) })
  }
  return { from: map(), to: map() }
}

function webgpu(copies: unknown[][]): DepthCopyRenderer {
  return { backend: { isWebGPUBackend: true }, copyTextureToTexture: (...copy) => { copies.push(copy) } }
}

it('copies a flat map whole on WebGPU', () => {
  const copies: unknown[][] = []
  const { from, to } = mapsOf('flat')

  copyShadowDepth(webgpu(copies), { from, to, face: 0 })

  expect(copies).toEqual([[from.depthTexture, to.depthTexture]])
})

it('copies one face of a cube map on WebGPU, to the same face', () => {
  const copies: unknown[][] = []
  const { from, to } = mapsOf('cube')

  copyShadowDepth(webgpu(copies), { from, to, face: 4 })

  expect(copies).toEqual([[
    from.depthTexture, to.depthTexture,
    new THREE.Box3(new THREE.Vector3(0, 0, 4), new THREE.Vector3(64, 64, 5)), new THREE.Vector3(0, 0, 4),
  ]])
})

const GL = {
  READ_FRAMEBUFFER: 1, DRAW_FRAMEBUFFER: 2, DEPTH_ATTACHMENT: 3, TEXTURE_2D: 4, TEXTURE_CUBE_MAP_POSITIVE_X: 10,
  SCISSOR_TEST: 5, DEPTH_BUFFER_BIT: 6, NEAREST: 7,
}

/** A WebGL2 backend that says what it was asked, with the camera's framebuffer bound and its scissor test on. */
function webgl(calls: unknown[][], textures = new Map<THREE.Texture, string>()): DepthCopyRenderer {
  const bound: Record<number, unknown> = { [GL.READ_FRAMEBUFFER]: 'camera', [GL.DRAW_FRAMEBUFFER]: 'camera' }
  let made = 0
  const gl = {
    ...GL,
    createFramebuffer: () => `copy ${(made += 1)}`,
    isEnabled: () => true,
    framebufferTexture2D: (...call: unknown[]) => { calls.push(['attach', ...call]) },
    blitFramebuffer: (...call: unknown[]) => { calls.push(['blit', bound[GL.READ_FRAMEBUFFER], bound[GL.DRAW_FRAMEBUFFER], ...call]) },
  }
  const state = {
    currentBoundFramebuffers: bound,
    bindFramebuffer: (target: number, framebuffer: unknown) => {
      bound[target] = framebuffer
      calls.push(['bind', target, framebuffer])
    },
    setScissorTest: (on: boolean) => { calls.push(['scissor', on]) },
  }
  const backend = { gl, state, textures, get(texture: THREE.Texture) { return { textureGPU: this.textures.get(texture) } } }
  return { backend, copyTextureToTexture: () => { throw new Error('WebGL2 copies by its own blit') } }
}

it.each([
  { kind: 'flat' as const, face: 0, side: GL.TEXTURE_2D },
  { kind: 'cube' as const, face: 3, side: GL.TEXTURE_CUBE_MAP_POSITIVE_X + 3 },
])('blits the depth of a $kind map on WebGL2 without the scissor test, and leaves the bindings as they were', ({ kind, face, side }) => {
  const calls: unknown[][] = []
  const { from, to } = mapsOf(kind)
  const textures = new Map<THREE.Texture, string>([[from.depthTexture as THREE.Texture, 'still'], [to.depthTexture as THREE.Texture, 'read']])

  copyShadowDepth(webgl(calls, textures), { from, to, face })

  const blit = calls.findIndex(([name]) => name === 'blit')
  expect(calls[blit]).toEqual(['blit', 'copy 1', 'copy 2', 0, 0, 64, 64, 0, 0, 64, 64, GL.DEPTH_BUFFER_BIT, GL.NEAREST])
  expect(calls.slice(0, blit).filter(([name]) => name === 'scissor')).toEqual([['scissor', false]])
  expect(calls.filter(([name]) => name === 'attach').map((call) => call[3])).toEqual([side, side, side, side])
  // From the map of what stands still into the one that materials read, and not the other way.
  expect(calls.slice(0, blit).filter(([name]) => name === 'attach').map((call) => [call[1], call[4]]))
    .toEqual([[GL.READ_FRAMEBUFFER, 'still'], [GL.DRAW_FRAMEBUFFER, 'read']])
  expect(calls.slice(-3)).toEqual([['bind', GL.READ_FRAMEBUFFER, 'camera'], ['bind', GL.DRAW_FRAMEBUFFER, 'camera'], ['scissor', true]])
})

it.each([
  ['gl', 'createFramebuffer'], ['gl', 'isEnabled'], ['gl', 'framebufferTexture2D'], ['gl', 'blitFramebuffer'],
  ['state', 'currentBoundFramebuffers'], ['state', 'bindFramebuffer'], ['state', 'setScissorTest'], [null, 'get'],
])('says so, before touching anything, when a WebGL2 backend has no %s %s', (part, member) => {
  const calls: unknown[][] = []
  const renderer = webgl(calls)
  const owner = (part ? Reflect.get(renderer.backend, part) : renderer.backend) as object
  expect(Reflect.deleteProperty(owner, member)).toBe(true)

  expect(() => copyShadowDepth(renderer, { ...mapsOf('flat'), face: 0 })).toThrow(/WebGL2/)
  expect(calls).toEqual([])
})

it('says so when the backend has no way to copy that it knows', () => {
  const renderer: DepthCopyRenderer = { backend: {}, copyTextureToTexture: () => {} }

  expect(() => copyShadowDepth(renderer, { ...mapsOf('flat'), face: 0 })).toThrow(/WebGL2/)
})
