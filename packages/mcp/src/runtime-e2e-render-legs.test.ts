import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

interface Leg {
  readonly backend: string
  readonly gpu: boolean
  readonly chromeArgs: readonly string[]
}

/** Runs the e2e's own `runtimeE2eRenderLegs` in a native Node process: the legs `pnpm test:e2e <args>` launches on `platform`. */
function legsFor(args: readonly string[], platform: string): readonly Leg[] | { error: string } {
  const script = `
    import { runtimeE2eRenderLegs } from './scripts/runtime-e2e-policy.mjs';
    try {
      console.log(JSON.stringify(runtimeE2eRenderLegs(${JSON.stringify(args)}, ${JSON.stringify(platform)})));
    } catch (error) {
      console.log(JSON.stringify({ error: error.message }));
    }
  `
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
  })) as readonly Leg[] | { error: string }
}

function softwareVerdicts(identities: readonly string[]): boolean[] {
  const script = `
    import { isSoftwareRenderer } from './scripts/runtime-e2e-render-legs.mjs';
    console.log(JSON.stringify(${JSON.stringify(identities)}.map(isSoftwareRenderer)));
  `
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
  })) as boolean[]
}

const SWIFTSHADER_VULKAN = ['--use-angle=vulkan', '--enable-features=Vulkan', '--use-vulkan=swiftshader']
const HOST_GPU = ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu', '--disable-gpu-compositing']

// Issue #304: without Vulkan in the GPU process, headless Linux Chrome loses the
// SwiftShader WebGPU device at the first canvas frame (the blank frames of #151,
// the mapped-buffer RangeError of #262).
it('gives the Linux WebGPU leg a Vulkan GPU process on SwiftShader and leaves the WebGL2 leg as it was', () => {
  expect(legsFor([], 'linux')).toEqual([
    { backend: 'webgl2', gpu: false, chromeArgs: ['--disable-features=WebGPUService'] },
    { backend: 'webgpu', gpu: false, chromeArgs: ['--enable-unsafe-webgpu', ...SWIFTSHADER_VULKAN] },
  ])
})

it('keeps the macOS legs on their own switches: headless Chrome there draws through Metal', () => {
  expect(legsFor([], 'darwin')).toEqual([
    { backend: 'webgl2', gpu: false, chromeArgs: ['--disable-features=WebGPUService'] },
    { backend: 'webgpu', gpu: false, chromeArgs: ['--enable-unsafe-webgpu'] },
  ])
})

it('puts both legs on the host GPU with --gpu, each still left with exactly one Render Backend', () => {
  expect(legsFor(['--', '--gpu', '--webgpu-shadows', '--group', 'core'], 'linux')).toEqual([
    { backend: 'webgl2', gpu: true, chromeArgs: ['--disable-features=WebGPUService', ...HOST_GPU] },
    { backend: 'webgpu', gpu: true, chromeArgs: ['--enable-unsafe-webgpu', ...HOST_GPU] },
  ])
})

it('refuses --gpu off Linux instead of launching switches that host has no use for', () => {
  expect(legsFor(['--gpu'], 'darwin')).toEqual({ error: expect.stringMatching(/--gpu selects ANGLE on Vulkan, for a Linux host; this host is darwin/) as unknown })
})

it('rejects a mistyped --gpu instead of quietly running on SwiftShader', () => {
  expect(legsFor(['--gpus'], 'linux')).toEqual({ error: 'unknown runtime e2e argument: --gpus' })
})

it('tells a CPU renderer from a GPU, so a --gpu leg that lands on SwiftShader fails its preflight', () => {
  expect(softwareVerdicts([
    'WebGPU: google swiftshader (fallback adapter)',
    'WebGL2: ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'WebGL2: llvmpipe (LLVM 19.1.7, 256 bits)',
    'WebGPU: nvidia blackwell',
    'WebGL2: ANGLE (NVIDIA, Vulkan 1.4.351 (NVIDIA NVIDIA GeForce RTX 5070 Ti (0x00002C05)), NVIDIA)',
  ])).toEqual([true, true, true, false, false])
})
