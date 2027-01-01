import * as THREE from 'three/webgpu'

interface TextureLimitReader {
  MAX_TEXTURE_SIZE: number
  getParameter(parameter: number): unknown
}

interface RenderFrameClock {
  frameId: number
  update(): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isTextureLimitReader(value: unknown): value is TextureLimitReader {
  return isRecord(value) && typeof value.MAX_TEXTURE_SIZE === 'number' && typeof value.getParameter === 'function'
}

function isRenderFrameClock(value: unknown): value is RenderFrameClock {
  return isRecord(value) && typeof value.frameId === 'number' && Number.isFinite(value.frameId) && typeof value.update === 'function'
}

/**
 * Three 0.186 has no public manual-frame pump. Keep this checked compatibility
 * boundary isolated: its RAF frame must not cache shadows/skeletons across
 * several fixed-frame renders. Native RAF updates must never be doubled.
 */
export function advanceRendererFrame(renderer: object, previous: number | null): number {
  const nodes = '_nodes' in renderer ? renderer._nodes : undefined
  const clock = isRecord(nodes) ? nodes.nodeFrame : undefined
  if (!isRenderFrameClock(clock)) throw new Error('3D renderer has no compatible NodeFrame clock (Three 0.186).')
  if (clock.frameId === previous) clock.update()
  return clock.frameId
}

function webgpuLimit(backend: object): unknown {
  const device = 'device' in backend ? backend.device : undefined
  const limits = isRecord(device) ? device.limits : undefined
  return isRecord(limits) ? limits.maxTextureDimension2D : undefined
}

function webglLimit(backend: object): unknown {
  const gl = 'gl' in backend ? backend.gl : undefined
  return isTextureLimitReader(gl) ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : undefined
}

const isWebGPU = (backend: object): boolean => 'isWebGPUBackend' in backend && backend.isWebGPUBackend === true

/** Read the initialized backend, never infer device limits from its API name. */
export function shadowTextureLimit(backend: object): number {
  const limit = isWebGPU(backend) ? webgpuLimit(backend) : webglLimit(backend)
  return typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : 0
}

/** What copying the depth of a shadow map uses of three's renderer. */
export interface DepthCopyRenderer {
  readonly backend: object
  copyTextureToTexture(source: THREE.Texture, target: THREE.Texture, region?: THREE.Box3 | null, position?: THREE.Vector3 | null): void
}

/** One face of a shadow map over the same face of another of its size; a flat map has face 0 alone. */
export interface DepthCopy {
  readonly from: THREE.RenderTarget
  readonly to: THREE.RenderTarget
  readonly face: number
}

/** What the blit uses of three's WebGL2 backend. */
interface DepthBlitBackend {
  readonly gl: WebGL2RenderingContext
  readonly state: {
    readonly currentBoundFramebuffers: Record<number, WebGLFramebuffer | null | undefined>
    bindFramebuffer(target: number, framebuffer: WebGLFramebuffer | null): unknown
    setScissorTest(on: boolean): void
  }
  get(texture: THREE.Texture): { readonly textureGPU: WebGLTexture }
}

function hasMethods(value: Record<string, unknown>, names: readonly string[]): boolean {
  return names.every((name) => typeof value[name] === 'function')
}

function isBlitContext(value: unknown): boolean {
  return isRecord(value) && hasMethods(value, ['createFramebuffer', 'isEnabled', 'framebufferTexture2D', 'blitFramebuffer'])
}

function isBlitState(value: unknown): boolean {
  return isRecord(value) && isRecord(value.currentBoundFramebuffers) && hasMethods(value, ['bindFramebuffer', 'setScissorTest'])
}

function isDepthBlitBackend(value: object): value is DepthBlitBackend {
  return 'gl' in value && isBlitContext(value.gl) && 'state' in value && isBlitState(value.state) && 'get' in value && typeof value.get === 'function'
}

interface Depths {
  readonly source: THREE.Texture
  readonly target: THREE.Texture
}

function depthsOf({ from, to }: DepthCopy): Depths {
  const { depthTexture: source } = from
  const { depthTexture: target } = to
  if (!source || !target) throw new Error('A shadow map has no depth texture to copy (Three 0.187).')
  return { source, target }
}

/** The two framebuffers that each context copies through. */
const blitFramebuffers = new WeakMap<WebGL2RenderingContext, readonly [WebGLFramebuffer, WebGLFramebuffer]>()

function framebuffersOf(gl: WebGL2RenderingContext): readonly [WebGLFramebuffer, WebGLFramebuffer] {
  let pair = blitFramebuffers.get(gl)
  if (!pair) {
    pair = [gl.createFramebuffer(), gl.createFramebuffer()]
    blitFramebuffers.set(gl, pair)
  }
  return pair
}

/**
 * three's own copy attaches a depth texture as `TEXTURE_2D`, which a face of a cube is not. The blit leaves the
 * bindings and the scissor test as it found them: the copy runs in the middle of the camera's pass.
 */
function blitDepth(backend: DepthBlitBackend, copy: DepthCopy, depths: Depths): void {
  const { gl, state } = backend
  const [read, draw] = framebuffersOf(gl)
  const side = depths.target instanceof THREE.CubeDepthTexture ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + copy.face : gl.TEXTURE_2D
  const attach = (binding: number, texture: WebGLTexture | null): void => gl.framebufferTexture2D(binding, gl.DEPTH_ATTACHMENT, side, texture, 0)
  const bound = [gl.READ_FRAMEBUFFER, gl.DRAW_FRAMEBUFFER].map((binding) => ({ binding, framebuffer: state.currentBoundFramebuffers[binding] ?? null }))
  const scissored = gl.isEnabled(gl.SCISSOR_TEST)
  state.setScissorTest(false)
  state.bindFramebuffer(gl.READ_FRAMEBUFFER, read)
  state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw)
  attach(gl.READ_FRAMEBUFFER, backend.get(depths.source).textureGPU)
  attach(gl.DRAW_FRAMEBUFFER, backend.get(depths.target).textureGPU)
  const { width, height } = copy.from
  gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST)
  attach(gl.READ_FRAMEBUFFER, null)
  attach(gl.DRAW_FRAMEBUFFER, null)
  for (const { binding, framebuffer } of bound) state.bindFramebuffer(binding, framebuffer)
  state.setScissorTest(scissored)
}

function copyOnWebGPU(renderer: DepthCopyRenderer, { from, face }: DepthCopy, { source, target }: Depths): void {
  if (!(target instanceof THREE.CubeDepthTexture)) {
    renderer.copyTextureToTexture(source, target)
    return
  }
  const region = new THREE.Box3(new THREE.Vector3(0, 0, face), new THREE.Vector3(from.width, from.height, face + 1))
  renderer.copyTextureToTexture(source, target, region, new THREE.Vector3(0, 0, face))
}

/** Copies the depth as it is, bit for bit, so what is then drawn over it gives the map that drawing all would. */
export function copyShadowDepth(renderer: DepthCopyRenderer, copy: DepthCopy): void {
  const depths = depthsOf(copy)
  const { backend } = renderer
  if (isWebGPU(backend)) copyOnWebGPU(renderer, copy, depths)
  else if (isDepthBlitBackend(backend)) blitDepth(backend, copy, depths)
  else throw new Error('3D renderer has no compatible WebGL2 backend to copy a shadow map (Three 0.187).')
}
