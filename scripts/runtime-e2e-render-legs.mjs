// The Chrome switches of the browser e2e's Render Backend legs (issue #140, ADR 0025;
// issue #304, ADR 0053), and the preflight that proves a `--gpu` leg reached the host's GPU.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

/**
 * WebGPU on SwiftShader needs Vulkan in the GPU process. Headless Linux Chrome
 * otherwise has neither Vulkan nor GL there, so no shared image can hold a WebGPU
 * canvas's swap chain texture: the first frame loses the device ("A valid external
 * Instance reference no longer exists"), every later draw is a silent no-op (the blank
 * frames of issue #151) and mapped buffers fail to create (the RangeError of issue
 * #262). Chrome ships its own Vulkan loader and SwiftShader ICD, so these need no host
 * driver. The benchmark uses the same switches (packages/bench/src/bench-args.ts).
 */
export const SWIFTSHADER_VULKAN_SWITCHES = Object.freeze(['--use-angle=vulkan', '--enable-features=Vulkan', '--use-vulkan=swiftshader'])

/**
 * The host's GPU through ANGLE on Vulkan, as the benchmark's `--gpu`. Headless, the GPU
 * compositor cannot create a Vulkan surface and falls back to software compositing; a
 * page that asks for a WebGPU adapter before that fallback gets none. Software
 * compositing from the start is the state the fallback reaches, without the race.
 */
export const HOST_GPU_SWITCHES = Object.freeze([
  '--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu', '--disable-gpu-compositing',
])

/**
 * The browser picks the Render Backend, so each leg launches Chrome with the switches
 * that leave it exactly one, and every Run Session of the leg must report that one. A
 * WebGPU leg that gets WebGL2 (or no adapter at all) fails; it never skips. By default
 * both legs render on SwiftShader; `gpu` puts both on the host's GPU (Linux only:
 * headless Chrome on macOS already draws through Metal).
 */
export function renderBackendLegs({ gpu = false, platform = process.platform } = {}) {
  if (gpu && platform !== 'linux') {
    throw new Error(`--gpu selects ANGLE on Vulkan, for a Linux host; this host is ${platform}, whose headless Chrome already draws on its GPU`)
  }
  const swiftShaderWebgpu = platform === 'linux' ? SWIFTSHADER_VULKAN_SWITCHES : []
  return [
    { backend: 'webgl2', gpu, chromeArgs: ['--disable-features=WebGPUService', ...(gpu ? HOST_GPU_SWITCHES : [])] },
    { backend: 'webgpu', gpu, chromeArgs: ['--enable-unsafe-webgpu', ...(gpu ? HOST_GPU_SWITCHES : swiftShaderWebgpu)] },
  ]
}

export const RENDER_BACKEND_LEGS = Object.freeze(renderBackendLegs())

/** Whether a renderer identity names a CPU renderer rather than a GPU. */
export function isSoftwareRenderer(identity) {
  return /swiftshader|llvmpipe|software|fallback/i.test(identity)
}

/** Runs in the page: the adapter (WebGPU) or the unmasked renderer string (WebGL2) the leg's Chrome draws on. */
async function rendererIdentity(backend) {
  await new Promise((resolve) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)))
  if (backend === 'webgpu') {
    const adapter = await globalThis.navigator.gpu?.requestAdapter({ featureLevel: 'compatibility' })
    if (!adapter) return 'no WebGPU adapter'
    const { vendor, architecture, description, isFallbackAdapter } = adapter.info
    return `WebGPU: ${[vendor, architecture, description].filter(Boolean).join(' ')}${isFallbackAdapter ? ' (fallback adapter)' : ''}`
  }
  const gl = globalThis.document.createElement('canvas').getContext('webgl2')
  if (!gl) return 'no WebGL2 context'
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return `WebGL2: ${gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)}`
}

/**
 * A `--gpu` leg must draw on the host's GPU: one that lands on SwiftShader (no driver,
 * a blocklisted GPU, a changed switch) fails here, before any Run Session, instead of
 * passing as a software run. Returns the renderer identity for the leg's result.
 */
export async function assertHostGpu({ playwright, executablePath, renderLeg }) {
  // A secure context with no page of its own: WebGPU is not exposed to about:blank.
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html')
    response.end('<!doctype html><title>gpu preflight</title>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const browser = await playwright.chromium.launch({ executablePath, headless: true, args: renderLeg.chromeArgs })
  try {
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    const identity = await page.evaluate(rendererIdentity, renderLeg.backend)
    assert.ok(
      !/^no /.test(identity) && !isSoftwareRenderer(identity),
      `--gpu: the ${renderLeg.backend} leg must draw on the host's GPU, got ${identity} (switches ${JSON.stringify(renderLeg.chromeArgs)})`,
    )
    return identity
  } finally {
    await browser.close()
    server.close()
  }
}
