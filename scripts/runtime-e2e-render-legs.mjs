// The Chrome switches of the browser e2e's Render Backend legs (issue #140, ADR 0025;
// issue #304, ADR 0053), and the preflight that proves a `--gpu` leg draws on the
// host's GPU and that its frames reach a capture.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

/**
 * WebGPU on SwiftShader needs Vulkan in the GPU process. Headless Linux Chrome
 * otherwise has neither Vulkan nor GL there, so no shared image can hold a WebGPU
 * canvas's swap chain texture: the first frame loses the device ("A valid external
 * Instance reference no longer exists"), every later draw is a silent no-op (the blank
 * frames of issue #151) and mapped buffers fail to create (the RangeError of issue
 * #262). Chrome ships SwiftShader's Vulkan, so these need no host driver. ANGLE runs on
 * SwiftShader too: on the system's Vulkan it needs a driver with VK_KHR_surface, and a
 * CI runner has none, so its GPU process would not start. The benchmark uses the same
 * switches (packages/bench/src/bench-args.ts).
 */
export const SWIFTSHADER_VULKAN_SWITCHES = Object.freeze(['--use-angle=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader'])

/**
 * The host's GPU through ANGLE on Vulkan. Headless, Chrome composites a page on a
 * Vulkan headless surface, and only a driver that can present to one shows a WebGPU
 * canvas in a capture: Mesa's RADV can, NVIDIA's driver cannot (the compositor falls
 * back to software and the canvas never reaches it). The benchmark, which reads no
 * pixels, adds `--disable-gpu-compositing` to these.
 */
export const HOST_GPU_SWITCHES = Object.freeze(['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu'])

/** The Vulkan loader's driver selection, forwarded to every Chrome of a `--gpu` leg. */
export const VULKAN_DRIVER_VARIABLES = Object.freeze(['VK_DRIVER_FILES', 'VK_ICD_FILENAMES'])

function vulkanDriverEnvironment(env) {
  return Object.fromEntries(VULKAN_DRIVER_VARIABLES.filter((name) => env[name]).map((name) => [name, env[name]]))
}

/**
 * The browser picks the Render Backend, so each leg launches Chrome with the switches
 * that leave it exactly one, and every Run Session of the leg must report that one. A
 * WebGPU leg that gets WebGL2 (or no adapter at all) fails; it never skips. By default
 * both legs render on SwiftShader; `gpu` puts both on the host's GPU (Linux only:
 * headless Chrome on macOS already draws through Metal), with the Vulkan driver the
 * environment selects, if any, in each leg's `env`.
 */
export function renderBackendLegs({ gpu = false, platform = process.platform, env = process.env } = {}) {
  if (gpu && platform !== 'linux') {
    throw new Error(`--gpu selects ANGLE on Vulkan, for a Linux host; this host is ${platform}, whose headless Chrome already draws on its GPU`)
  }
  const switches = legSwitches(gpu, platform)
  const legEnv = gpu ? vulkanDriverEnvironment(env) : {}
  return [
    { backend: 'webgl2', gpu, env: legEnv, chromeArgs: ['--disable-features=WebGPUService', ...switches.webgl2] },
    { backend: 'webgpu', gpu, env: legEnv, chromeArgs: ['--enable-unsafe-webgpu', ...switches.webgpu] },
  ]
}

/** Each leg's switches besides its backend selector: the host's GPU, or SwiftShader (with Vulkan for WebGPU on Linux). */
function legSwitches(gpu, platform) {
  if (gpu) return { webgl2: HOST_GPU_SWITCHES, webgpu: HOST_GPU_SWITCHES }
  return { webgl2: [], webgpu: platform === 'linux' ? SWIFTSHADER_VULKAN_SWITCHES : [] }
}

/** Whether a renderer identity names a CPU renderer rather than a GPU. */
export function isSoftwareRenderer(identity) {
  return /swiftshader|llvmpipe|lavapipe|software|fallback/i.test(identity)
}

/** Runs in the page (self-contained, as page.evaluate needs): clears the canvas red with WebGL2 and names the renderer. */
async function drawRedWebgl2() {
  await new Promise((resolve) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)))
  const gl = globalThis.document.getElementById('preflight').getContext('webgl2')
  if (!gl) return 'no WebGL2 context'
  gl.clearColor(1, 0, 0, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  // Without the extension the string is masked ("WebKit WebGL"), which names no device: fail closed.
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return info ? `WebGL2: ${gl.getParameter(info.UNMASKED_RENDERER_WEBGL)}` : 'no WebGL2 renderer info'
}

/** Runs in the page (self-contained): clears the canvas red with WebGPU and names the adapter. */
async function drawRedWebgpu() {
  const { document, navigator, requestAnimationFrame } = globalThis
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const adapter = await navigator.gpu?.requestAdapter({ featureLevel: 'compatibility' })
  if (!adapter) return 'no WebGPU adapter'
  const device = await adapter.requestDevice()
  const context = document.getElementById('preflight').getContext('webgpu')
  context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' })
  const encoder = device.createCommandEncoder()
  const view = context.getCurrentTexture().createView()
  encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [1, 0, 0, 1] }] }).end()
  device.queue.submit([encoder.finish()])
  await device.queue.onSubmittedWorkDone()
  const { vendor, architecture, description, isFallbackAdapter } = adapter.info
  const name = [vendor, architecture, description].filter(Boolean).join(' ')
  if (!name) return 'no WebGPU adapter info'
  return `WebGPU: ${name}${isFallbackAdapter ? ' (fallback adapter)' : ''}`
}

/** Runs in a page: the RGBA of a one-pixel PNG. */
async function pixelOf(base64) {
  const image = new globalThis.Image()
  image.src = `data:image/png;base64,${base64}`
  await image.decode()
  const context = new globalThis.OffscreenCanvas(1, 1).getContext('2d')
  context.drawImage(image, 0, 0)
  return [...context.getImageData(0, 0, 1, 1).data]
}

const PREFLIGHT_PAGE = '<!doctype html><title>gpu preflight</title><body style="margin:0;background:#fff">'
  + '<canvas id="preflight" width="64" height="64" style="width:64px;height:64px"></canvas>'

/** The leg's Chrome draws red on its backend; the identity it drew on and the pixel a page capture shows. */
async function drawAndCapture({ playwright, executablePath, renderLeg }) {
  // A secure context with no page of its own: WebGPU is not exposed to about:blank.
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html')
    response.end(PREFLIGHT_PAGE)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await playwright.chromium.launch({
      executablePath, headless: true, args: renderLeg.chromeArgs, env: { ...process.env, ...renderLeg.env },
    })
    const page = await browser.newPage({ viewport: { width: 128, height: 128 } })
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    const identity = await page.evaluate(renderLeg.backend === 'webgpu' ? drawRedWebgpu : drawRedWebgl2)
    // The capture goes through the compositor, as a Run Session's screenshot does.
    const shot = await page.screenshot({ clip: { x: 32, y: 32, width: 1, height: 1 } })
    const pixel = await page.evaluate(pixelOf, shot.toString('base64'))
    return { identity, pixel }
  } finally {
    await browser?.close()
    server.close()
  }
}

/**
 * A `--gpu` leg must draw on the host's GPU, and its frames must reach a capture: one
 * that lands on SwiftShader (no driver, a blocklisted GPU, a changed switch) or whose
 * driver cannot composite a headless page fails here, before any Run Session, instead
 * of passing as a software run or as blank frames. Returns the renderer identity.
 */
export async function assertHostGpu({ playwright, executablePath, renderLeg }) {
  const { identity, pixel } = await drawAndCapture({ playwright, executablePath, renderLeg })
  const where = `(switches ${JSON.stringify(renderLeg.chromeArgs)}, Vulkan driver ${JSON.stringify(renderLeg.env ?? {})})`
  assert.ok(!/^no /.test(identity) && !isSoftwareRenderer(identity), `--gpu: the ${renderLeg.backend} leg must draw on the host's GPU, got ${identity} ${where}`)
  assert.deepEqual(
    pixel.slice(0, 3),
    [255, 0, 0],
    `--gpu: the ${renderLeg.backend} leg drew red on ${identity}, but a page capture shows ${JSON.stringify(pixel)}: this Vulkan driver cannot composite a headless page `
      + `(NVIDIA's cannot). Select one that can with VK_DRIVER_FILES, e.g. Mesa's: VK_DRIVER_FILES=/usr/share/vulkan/icd.d/radeon_icd.json ${where}`,
  )
  return identity
}
