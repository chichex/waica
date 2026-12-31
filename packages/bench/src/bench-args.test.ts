import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { benchHostRefusal, captureDirectory, captureFile, chromeLaunchArgs, parseBenchArgs, parseRemoteArgs } from './bench-args.ts'
import { CAPTURE_SCENARIOS } from './sweep.ts'

describe('parseBenchArgs', () => {
  it('defaults to a plain run', () => {
    expect(parseBenchArgs([])).toEqual({ check: false, gpu: false, local: false, updateBaseline: false, backend: undefined })
  })

  it('reads --check, --local and --update-baseline', () => {
    expect(parseBenchArgs(['--check', '--local'])).toEqual({
      check: true,
      gpu: false,
      local: true,
      updateBaseline: false,
      backend: undefined,
    })
    expect(parseBenchArgs(['--update-baseline']).updateBaseline).toBe(true)
  })

  it('reads --gpu', () => {
    expect(parseBenchArgs(['--gpu']).gpu).toBe(true)
  })

  it.each(['webgl2', 'webgpu', 'both'])('selects %s independently of hardware access, locally and remotely', (backend) => {
    expect(parseBenchArgs([`--backend=${backend}`])).toMatchObject({ backend, gpu: false })
    expect(parseRemoteArgs(['--gpu', `--backend=${backend}`, '--check'])).toMatchObject({ backend, gpu: true, check: true })
  })

  it('rejects unknown flags, including names inherited from Object.prototype', () => {
    expect(() => parseBenchArgs(['--fast'])).toThrow(/unknown flag: --fast/)
    expect(() => parseBenchArgs(['constructor'])).toThrow(/unknown flag: constructor/)
    expect(() => parseBenchArgs(['toString'])).toThrow(/unknown flag: toString/)
  })

  it('rejects --update-baseline with --check, which could never fail', () => {
    expect(() => parseBenchArgs(['--update-baseline', '--check'])).toThrow(/cannot be combined/)
  })

  it('rejects invalid and repeated backend selectors', () => {
    expect(() => parseBenchArgs(['--backend=auto'])).toThrow(/--backend/)
    expect(() => parseBenchArgs(['--backend=webgl2', '--backend=webgpu'])).toThrow(/only.*once/)
  })
})

describe('--capture (issue #435)', () => {
  it.each(['webgl2', 'webgpu', 'both'])('takes a folder, with --backend=%s', (backend) => {
    expect(parseBenchArgs(['--capture=before', `--backend=${backend}`])).toMatchObject({ capture: 'before', backend })
  })

  it.each(['--capture', '--capture='])('rejects %s, which names no folder', (flag) => {
    expect(() => parseBenchArgs([flag])).toThrow(/--capture needs a folder/)
  })

  it.each(['--check', '--update-baseline', '--gpu'])('cannot be combined with %s', (flag) => {
    expect(() => parseBenchArgs(['--capture=before', flag])).toThrow(/--capture cannot be combined/)
  })

  it('stays on this machine: bench:remote rejects it', () => {
    expect(() => parseRemoteArgs(['--capture=before', '--backend=webgl2'])).toThrow(/bench:remote: --capture/)
  })

  it('saves a relative folder under the one pnpm was called from, and an absolute one as it is', () => {
    expect(captureDirectory('before', { INIT_CWD: '/work/waica' }, '/work/waica/packages/bench')).toBe('/work/waica/before')
    expect(captureDirectory('before', {}, '/work/waica')).toBe('/work/waica/before')
    expect(captureDirectory('/tmp/before', { INIT_CWD: '/work/waica' }, '/work/waica')).toBe('/tmp/before')
  })

  it('saves one file per scene, named after it and the backend (issue #475)', () => {
    expect(CAPTURE_SCENARIOS.map((scenario) => captureFile('/tmp/before', scenario, 'webgl2'))).toEqual([
      '/tmp/before/indoor-room-webgl2.png',
      '/tmp/before/night-forest-webgl2.png',
    ])
  })
})

describe('--shadow-lights (issue #458)', () => {
  it('takes the limits a scene takes, on the backend and the GPU asked for', () => {
    for (const lights of [0, 1, 2, 3, 4]) expect(parseBenchArgs([`--shadow-lights=${lights}`]).shadowLights).toBe(lights)
    expect(parseBenchArgs(['--shadow-lights=2', '--backend=webgpu', '--gpu'])).toMatchObject({ shadowLights: 2, backend: 'webgpu', gpu: true })
    expect(parseBenchArgs([])).not.toHaveProperty('shadowLights')
  })

  it.each(['--shadow-lights', '--shadow-lights=', '--shadow-lights=5', '--shadow-lights=-1', '--shadow-lights=1.5', '--shadow-lights=two'])('rejects %s', (flag) => {
    expect(() => parseBenchArgs([flag])).toThrow(/--shadow-lights needs a number of lights from 0 to 4/)
  })

  it.each(['--check', '--update-baseline', '--capture=before'])('cannot be combined with %s', (flag) => {
    expect(() => parseBenchArgs(['--shadow-lights=2', flag])).toThrow(/--shadow-lights cannot be combined/)
  })

  it('stays on this machine: bench:remote rejects it instead of measuring the sweep', () => {
    expect(() => parseRemoteArgs(['--shadow-lights=2', '--backend=webgpu'])).toThrow(/bench:remote: --shadow-lights/)
  })
})

describe('benchHostRefusal', () => {
  it('refuses macOS and points to bench:remote', () => {
    const message = benchHostRefusal('darwin', parseBenchArgs([]))
    expect(message).toMatch(/Linux host/)
    expect(message).toMatch(/pnpm bench:remote/)
  })

  it('lets --local override the refusal on macOS', () => {
    expect(benchHostRefusal('darwin', parseBenchArgs(['--local']))).toBeNull()
  })

  it('allows Linux', () => {
    expect(benchHostRefusal('linux', parseBenchArgs([]))).toBeNull()
  })
})

describe('parseRemoteArgs', () => {
  it('accepts --gpu, which the host run receives', () => {
    expect(parseRemoteArgs(['--gpu']).gpu).toBe(true)
  })

  it('accepts --check and --update-baseline', () => {
    expect(parseRemoteArgs(['--check']).check).toBe(true)
    expect(parseRemoteArgs(['--update-baseline']).updateBaseline).toBe(true)
  })

  it('rejects --local, which has no effect on the remote host', () => {
    expect(() => parseRemoteArgs(['--local'])).toThrow(/--local/)
  })
})

describe('chromeLaunchArgs', () => {
  it.each([false, true])('forces browser capabilities without conflating --gpu=%s with backend', (gpu) => {
    const webgl = chromeLaunchArgs(gpu, 'webgl2')
    const webgpu = chromeLaunchArgs(gpu, 'webgpu')
    expect(webgl).toContain('--disable-features=WebGPUService')
    expect(webgl).not.toContain('--enable-unsafe-webgpu')
    expect(webgpu).toContain('--enable-unsafe-webgpu')
    expect(webgpu).not.toContain('--disable-features=WebGPUService')
    expect(webgl.includes('--ignore-gpu-blocklist')).toBe(gpu)
    expect(webgpu.includes('--ignore-gpu-blocklist')).toBe(gpu)
  })

  it('renders in software with SwiftShader by default', () => {
    expect(chromeLaunchArgs(false)).toEqual(['--enable-unsafe-swiftshader'])
  })

  it('renders on the host GPU through ANGLE on Vulkan with --gpu', () => {
    const args = chromeLaunchArgs(true)
    expect(args).toContain('--use-angle=vulkan')
    expect(args).toContain('--ignore-gpu-blocklist')
    expect(args).not.toContain('--enable-unsafe-swiftshader')
  })

  // Issue #304: headless, a GPU process without Vulkan has no shared image that can
  // hold a WebGPU canvas's swap chain, so the first frame loses the device. ANGLE on
  // SwiftShader, not on the system's Vulkan: a CI runner has no Vulkan driver, and
  // ANGLE on Vulkan there fails for want of VK_KHR_surface.
  it('gives WebGPU on SwiftShader a Vulkan GPU process, all on SwiftShader', () => {
    const webgpu = chromeLaunchArgs(false, 'webgpu')
    expect(webgpu).toEqual(expect.arrayContaining(['--use-angle=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader']))
    expect(webgpu).not.toContain('--use-angle=vulkan')
    expect(chromeLaunchArgs(false, 'webgl2')).toEqual(['--enable-unsafe-swiftshader', '--disable-features=WebGPUService'])
  })

  // Issue #304: headless, the GPU compositor cannot make a Vulkan surface and falls
  // back to software; a page that asks for a WebGPU adapter before then gets none.
  it.each([undefined, 'webgl2', 'webgpu'] as const)('starts --gpu with software compositing (backend %s)', (backend) => {
    const args = chromeLaunchArgs(true, backend)
    expect(args).toContain('--disable-gpu-compositing')
    expect(args).not.toContain('--use-vulkan=swiftshader')
  })
})

describe('chromeLaunchArgs and the browser e2e', () => {
  it('launches WebGPU with the switches the browser e2e uses, so a bench and an e2e on one host draw alike', () => {
    const script = `
      import { HOST_GPU_SWITCHES, SWIFTSHADER_VULKAN_SWITCHES } from './scripts/runtime-e2e-render-legs.mjs';
      console.log(JSON.stringify({ gpu: HOST_GPU_SWITCHES, swiftShader: SWIFTSHADER_VULKAN_SWITCHES }));
    `
    const e2e = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)), encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
    })) as { gpu: string[]; swiftShader: string[] }
    // The bench reads no pixels, so it starts with software compositing (see chromeLaunchArgs).
    expect(chromeLaunchArgs(true, 'webgpu')).toEqual([...e2e.gpu, '--disable-gpu-compositing', '--enable-unsafe-webgpu'])
    expect(chromeLaunchArgs(false, 'webgpu')).toEqual(['--enable-unsafe-swiftshader', '--enable-unsafe-webgpu', ...e2e.swiftShader])
  })
})
