import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

interface Leg {
  readonly backend: string
  readonly gpu: boolean
  readonly env: Readonly<Record<string, string>>
  readonly chromeArgs: readonly string[]
}

/** Runs the e2e's own `runtimeE2eRenderLegs` in a native Node process: the legs `pnpm test:e2e <args>` launches on `platform` under `env`. */
function legsFor(args: readonly string[], platform: string, env: Record<string, string> = {}): readonly Leg[] | { error: string } {
  const script = `
    import { runtimeE2eRenderLegs } from './scripts/runtime-e2e-policy.mjs';
    try {
      console.log(JSON.stringify(runtimeE2eRenderLegs(${JSON.stringify(args)}, ${JSON.stringify(platform)}, ${JSON.stringify(env)})));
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

const SWIFTSHADER_VULKAN = ['--use-angle=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader']
const HOST_GPU = ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu']

// Issue #304: without Vulkan in the GPU process, headless Linux Chrome loses the
// SwiftShader WebGPU device at the first canvas frame (the blank frames of #151,
// the mapped-buffer RangeError of #262). ANGLE runs on SwiftShader too: on a CI runner
// with no Vulkan driver, ANGLE on the system's Vulkan cannot start the GPU process.
it('gives the Linux WebGPU leg a Vulkan GPU process on SwiftShader and leaves the WebGL2 leg as it was', () => {
  expect(legsFor([], 'linux', { VK_DRIVER_FILES: '/usr/share/vulkan/icd.d/radeon_icd.json' })).toEqual([
    { backend: 'webgl2', gpu: false, env: {}, chromeArgs: ['--disable-features=WebGPUService'] },
    { backend: 'webgpu', gpu: false, env: {}, chromeArgs: ['--enable-unsafe-webgpu', ...SWIFTSHADER_VULKAN] },
  ])
})

it('keeps the macOS legs on their own switches: headless Chrome there draws through Metal', () => {
  expect(legsFor([], 'darwin')).toEqual([
    { backend: 'webgl2', gpu: false, env: {}, chromeArgs: ['--disable-features=WebGPUService'] },
    { backend: 'webgpu', gpu: false, env: {}, chromeArgs: ['--enable-unsafe-webgpu'] },
  ])
})

it('puts both legs on the host GPU with --gpu, each still left with exactly one Render Backend', () => {
  expect(legsFor(['--', '--gpu', '--webgpu-shadows', '--group', 'core'], 'linux')).toEqual([
    { backend: 'webgl2', gpu: true, env: {}, chromeArgs: ['--disable-features=WebGPUService', ...HOST_GPU] },
    { backend: 'webgpu', gpu: true, env: {}, chromeArgs: ['--enable-unsafe-webgpu', ...HOST_GPU] },
  ])
})

// Issue #304: NVIDIA's driver cannot composite a headless page, so a WebGPU canvas on it
// never reaches a capture; the gate picks a driver that can, and the MCP's Chrome needs it too.
it('hands a --gpu leg the Vulkan driver the environment selects, and nothing else of it', () => {
  const env = { VK_DRIVER_FILES: '/usr/share/vulkan/icd.d/radeon_icd.json', VK_ICD_FILENAMES: '/old.json', HOME: '/home/someone' }
  const legs = legsFor(['--gpu'], 'linux', env)
  if ('error' in legs) throw new Error(legs.error)
  expect(legs.map((leg) => leg.env)).toEqual([
    { VK_DRIVER_FILES: '/usr/share/vulkan/icd.d/radeon_icd.json', VK_ICD_FILENAMES: '/old.json' },
    { VK_DRIVER_FILES: '/usr/share/vulkan/icd.d/radeon_icd.json', VK_ICD_FILENAMES: '/old.json' },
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
    'WebGPU: mesa lavapipe',
    'WebGPU: nvidia blackwell',
    'WebGL2: ANGLE (NVIDIA, Vulkan 1.4.351 (NVIDIA NVIDIA GeForce RTX 5070 Ti (0x00002C05)), NVIDIA)',
    'WebGPU: amd rdna-2',
  ])).toEqual([true, true, true, true, false, false, false])
})
