import { join, resolve } from 'node:path'
import { SWEEP, type ScenarioName } from './sweep.ts'

export type BackendSelection = 'webgl2' | 'webgpu' | 'both'

export interface BenchArgs {
  /** Browser capability selection for testing; absent preserves automatic choice. */
  backend?: BackendSelection
  /** Save a screenshot of each reference scene in this folder, instead of measuring the sweep. */
  capture?: string
  /** Compare counters with the committed baselines and fail on any difference. */
  check: boolean
  /** Render on the host's GPU (ANGLE on Vulkan) instead of SwiftShader. */
  gpu: boolean
  /** Run on this machine even if it is macOS. */
  local: boolean
  /** Measure only the indoor room, without a limit of lights with shadows and with this one, instead of the sweep. */
  shadowLights?: number
  /** Rewrite baselines/*.json from this run's results. */
  updateBaseline: boolean
}

const FLAGS: Record<string, Exclude<keyof BenchArgs, 'backend' | 'capture' | 'shadowLights'>> = {
  '--check': 'check',
  '--gpu': 'gpu',
  '--local': 'local',
  '--update-baseline': 'updateBaseline',
}

const BACKEND_SELECTIONS: readonly BackendSelection[] = ['webgl2', 'webgpu', 'both']

function backendFlag(flag: string): BackendSelection | undefined {
  if (!flag.startsWith('--backend=')) return undefined
  const backend = BACKEND_SELECTIONS.find((value) => flag === `--backend=${value}`)
  if (!backend) throw new Error('bench: --backend must be webgl2, webgpu or both')
  return backend
}

/** The folder of `--capture=<folder>`; undefined for any other flag. */
function captureFlag(flag: string): string | undefined {
  if (flag !== '--capture' && !flag.startsWith('--capture=')) return undefined
  const folder = flag.slice('--capture='.length)
  if (!folder) throw new Error('bench: --capture needs a folder, as in --capture=captures')
  return folder
}

/** The limit of `--shadow-lights=<0 to 4>`, the values `render.shadows.maxLights` takes; undefined for any other flag. */
function shadowLightsFlag(flag: string): number | undefined {
  if (flag !== '--shadow-lights' && !flag.startsWith('--shadow-lights=')) return undefined
  const lights = /^--shadow-lights=([0-4])$/.exec(flag)?.[1]
  if (lights === undefined) throw new Error('bench: --shadow-lights needs a number of lights from 0 to 4, as in --shadow-lights=2')
  return Number(lights)
}

/** Adds a flag that carries a value of its own; false when it is not one. */
function readValueFlag(args: BenchArgs, flag: string): boolean {
  const backend = backendFlag(flag)
  if (backend !== undefined && args.backend !== undefined) throw new Error('bench: --backend may only be specified once')
  const capture = captureFlag(flag)
  const shadowLights = shadowLightsFlag(flag)
  if (backend !== undefined) args.backend = backend
  if (capture !== undefined) args.capture = capture
  if (shadowLights !== undefined) args.shadowLights = shadowLights
  return [backend, capture, shadowLights].some((value) => value !== undefined)
}

function assertCompatibleFlags(args: BenchArgs): void {
  if (args.updateBaseline && args.check) {
    // Rewriting first and comparing after would always match.
    throw new Error('bench: --update-baseline and --check cannot be combined')
  }
  if (args.capture !== undefined && (args.check || args.updateBaseline || args.gpu)) {
    // A capture compares and records nothing, and --gpu turns off the GPU compositing a screenshot needs.
    throw new Error('bench: --capture cannot be combined with --check, --update-baseline or --gpu')
  }
}

function assertShadowLightsAlone({ shadowLights, check, updateBaseline, capture }: BenchArgs): void {
  if (shadowLights === undefined || !(check || updateBaseline || capture !== undefined)) return
  // Its frames are of another size and half of them under a limit: no baseline is theirs.
  throw new Error('bench: --shadow-lights cannot be combined with --check, --update-baseline or --capture')
}

export function parseBenchArgs(argv: readonly string[]): BenchArgs {
  const args: BenchArgs = { check: false, gpu: false, local: false, updateBaseline: false, backend: undefined }
  for (const flag of argv) {
    if (readValueFlag(args, flag)) continue
    const key = Object.hasOwn(FLAGS, flag) ? FLAGS[flag] : undefined
    if (!key) throw new Error(`bench: unknown flag: ${flag}`)
    args[key] = true
  }
  assertCompatibleFlags(args)
  assertShadowLightsAlone(args)
  return args
}

/** Where a capture is saved: a relative folder starts where pnpm was called (INIT_CWD), not in packages/bench, where it runs this. */
export function captureDirectory(folder: string, env: Readonly<Record<string, string | undefined>>, cwd: string): string {
  return resolve(env.INIT_CWD ?? cwd, folder)
}

/** The image of one scene in a capture's `directory`, named after the scene and the backend that drew it. */
export function captureFile(directory: string, scenario: ScenarioName, backend: Exclude<BackendSelection, 'both'>): string {
  return join(directory, `${SWEEP[scenario].kind}-${backend}.png`)
}

/** `bench:remote` flags: the same as `bench`, minus --local, which the remote run ignores, --capture, whose image would stay on the host, and --shadow-lights, which streams no results back. */
export function parseRemoteArgs(argv: readonly string[]): BenchArgs {
  const args = parseBenchArgs(argv)
  if (args.local) throw new Error('bench:remote: --local has no effect on the remote host')
  if (args.capture !== undefined) throw new Error('bench:remote: --capture saves its image on the machine that runs it; use `pnpm bench` there')
  if (args.shadowLights !== undefined) throw new Error('bench:remote: --shadow-lights prints its times on the machine that runs it; use `pnpm bench` there')
  return args
}

/**
 * The benchmark loads a machine with a real browser and large scenes, so it
 * is meant for a Linux host; on macOS it refuses unless asked with --local.
 * Returns the refusal message, or null when the run may proceed.
 */
export function benchHostRefusal(platform: string, args: BenchArgs): string | null {
  if (platform !== 'darwin' || args.local) return null
  return [
    'bench: refusing to run on macOS — the benchmark runs on a Linux host.',
    'Run it remotely with `WAICA_BENCH_HOST=<host> pnpm bench:remote`, or pass --local to run here anyway.',
  ].join('\n')
}

/**
 * The host's GPU through ANGLE on Vulkan (verified on chichex-linux: an RTX
 * 5070 Ti). Headless, NVIDIA's driver cannot present to the compositor's
 * Vulkan surface, so Chrome falls back to software compositing; a page that
 * asks for a WebGPU adapter before that fallback gets none ("A valid external
 * Instance reference no longer exists") and the Game falls back to WebGL2.
 * The bench reads no pixels, so it starts with software compositing, the
 * state the fallback reaches, without the race (issue #304). The e2e's
 * `--gpu` uses these switches without that one: it needs its frames composited.
 */
const HOST_GPU_SWITCHES = ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu', '--disable-gpu-compositing']

/**
 * WebGPU on SwiftShader needs Vulkan in the GPU process: without it no shared
 * image can hold a WebGPU canvas's swap chain texture, so the first frame
 * loses the device and every later one is a silent no-op (issues #151, #262,
 * #304). Chrome ships SwiftShader's Vulkan, so the switches need no host
 * driver; ANGLE runs on it too, because ANGLE on the system's Vulkan needs a
 * driver with VK_KHR_surface, which a CI runner does not have.
 */
const SWIFTSHADER_VULKAN_SWITCHES = ['--use-angle=swiftshader', '--enable-features=Vulkan', '--use-vulkan=swiftshader']

/**
 * Headless Chrome on a host with no display falls back to SwiftShader, a
 * CPU renderer: the worst case. With --gpu it renders on the host's GPU.
 * The renderer each result records says which one actually ran. The e2e's
 * Render Backend legs share these switches (scripts/runtime-e2e-render-legs.mjs).
 */
export function chromeLaunchArgs(gpu: boolean, backend?: Exclude<BackendSelection, 'both'>): string[] {
  const args = gpu ? [...HOST_GPU_SWITCHES] : ['--enable-unsafe-swiftshader']
  if (backend === 'webgl2') args.push('--disable-features=WebGPUService')
  if (backend === 'webgpu') args.push('--enable-unsafe-webgpu', ...(gpu ? [] : SWIFTSHADER_VULKAN_SWITCHES))
  return args
}
