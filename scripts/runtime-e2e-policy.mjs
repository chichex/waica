import { RUNTIME_E2E_SUB_LEGS } from './runtime-e2e.mjs'
import { renderBackendLegs } from './runtime-e2e-render-legs.mjs'

/**
 * The runtime e2e's sub-legs (RUNTIME_E2E_SUB_LEGS, named after runRuntimeE2e's
 * `include*` options) in the groups CI runs as parallel jobs
 * (`.github/workflows/ci.yml`). By default a group runs on both Render Backends
 * in one process, so a cross-backend assertion (the third-person pose hash at
 * frame 13) stays inside its group; CI runs only the WebGL2 leg (ADR 0054).
 * Reload and Alias run inside the happy path, so they stay in its group. The
 * third-person leg's fight and respawn, its slowest Run Sessions, are groups of
 * their own. With no `--group`, every group runs, as `pnpm test:e2e` always did.
 */
export const RUNTIME_E2E_GROUPS = Object.freeze({
  core: Object.freeze([
    'HappyPath', 'Reload', 'Alias', 'Projection', 'Topdown', 'Isometric', 'SceneSwap', 'SceneFade', 'BatchParity',
    'Lighting', 'PixelPerfect', 'AssetPrepare', 'PlatformerSlopes', 'Negative', 'SignalShutdown',
  ]),
  'third-person': Object.freeze(['ThirdPerson', 'ThirdPersonEnvironment']),
  'third-person-combat': Object.freeze(['ThirdPersonCombat']),
  'third-person-respawn': Object.freeze(['ThirdPersonRespawn']),
  shadows: Object.freeze(['ShadowLeg']),
  editor: Object.freeze(['Editor3d', 'EditorFallback', 'ThirdPartyArchetype']),
  'web-export': Object.freeze(['WebExport']),
})

function knownGroup(name) {
  if (typeof name === 'string' && Object.hasOwn(RUNTIME_E2E_GROUPS, name)) return name
  throw new Error(`unknown runtime e2e group: ${String(name)} (known: ${Object.keys(RUNTIME_E2E_GROUPS).join(', ')})`)
}

/** What `--backend` takes: one Render Backend leg, or both (the default). */
const BACKEND_CHOICES = Object.freeze(['webgl2', 'webgpu', 'both'])

function knownBackend(name) {
  if (BACKEND_CHOICES.includes(name)) return name
  throw new Error(`unknown runtime e2e Render Backend: ${String(name)} (known: ${BACKEND_CHOICES.join(', ')})`)
}

/** A request that names no leg it could run on is a mistake, never a quietly smaller run. */
function assertConsistent(parsed, backendGiven) {
  if (backendGiven > 1) throw new Error('runtime e2e: --backend was given more than once')
  if (parsed.webgpuShadows && parsed.backend === 'webgl2') {
    throw new Error('runtime e2e: --webgpu-shadows asks for WebGPU shadow pixels, but --backend webgl2 runs no WebGPU leg')
  }
}

/** `[--] [--webgpu-shadows] [--gpu] [--backend webgl2|webgpu|both] [--group <name>]...`; anything else is a mistake, never a smaller run. */
function parseArguments(argv) {
  const rest = argv[0] === '--' ? argv.slice(1) : [...argv]
  const parsed = { webgpuShadows: false, gpu: false, backend: 'both', groups: [] }
  let backendGiven = 0
  while (rest.length > 0) {
    const arg = rest.shift()
    if (arg === '--webgpu-shadows') parsed.webgpuShadows = true
    else if (arg === '--gpu') parsed.gpu = true
    else if (arg === '--backend') {
      parsed.backend = knownBackend(rest.shift())
      backendGiven += 1
    } else if (arg === '--group') parsed.groups.push(knownGroup(rest.shift()))
    else throw new Error(`unknown runtime e2e argument: ${arg}`)
  }
  assertConsistent(parsed, backendGiven)
  return parsed
}

/**
 * The Render Backend legs `pnpm test:e2e <args>` runs: both by default, or the one
 * `--backend` names (CI runs `webgl2`, ADR 0054); on SwiftShader by default, on the
 * host's GPU with `--gpu` (issue #304, ADR 0053), which the release gate uses.
 */
export function runtimeE2eRenderLegs(argv = [], platform = process.platform, env = process.env) {
  const { gpu, backend } = parseArguments(argv)
  const legs = renderBackendLegs({ gpu, platform, env }).filter((leg) => backend === 'both' || leg.backend === backend)
  assertVerifiesSomething(legs.map((leg) => leg.backend), argv)
  return legs
}

/**
 * A run whose every leg selects no sub-leg would skip them all and pass having
 * verified nothing: the shadows group on the WebGPU leg alone without
 * `--webgpu-shadows`. It is refused, like the other requests that run nothing.
 */
function assertVerifiesSomething(backends, argv) {
  if (backends.some((backend) => selectedSubLegs(runtimeE2eRunOptions(backend, argv)).length > 0)) return
  throw new Error(
    `runtime e2e: the request selects no sub-leg on the ${backends.join(' or ')} leg, so it would verify nothing `
      + '(the shadows group runs on WebGPU only with --webgpu-shadows)',
  )
}

/** Only new shadow pixels are capability-dependent; the legacy checks run on every leg that runs. */
export function runtimeE2eLegOptions(backend, argv = []) {
  const requested = backend === 'webgl2' || parseArguments(argv).webgpuShadows
  return { includeShadows: requested, includeEditorShadows: requested }
}

/**
 * Every `include*` option runRuntimeE2e takes on `backend`, each set
 * explicitly: on for the selected groups' sub-legs, off for every other one,
 * under the shadow policy.
 */
export function runtimeE2eRunOptions(backend, argv = []) {
  const { groups } = parseArguments(argv)
  const selected = new Set((groups.length > 0 ? groups : Object.keys(RUNTIME_E2E_GROUPS)).flatMap((group) => RUNTIME_E2E_GROUPS[group]))
  const legs = RUNTIME_E2E_SUB_LEGS.map((leg) => [`include${leg}`, selected.has(leg)])
  const shadows = runtimeE2eLegOptions(backend, argv)
  return { ...Object.fromEntries(legs), ...shadows, includeShadowLeg: selected.has('ShadowLeg') && shadows.includeShadows }
}

/**
 * The sub-legs runRuntimeE2e runs under `options`. Only an explicit `false`
 * turns one off: a left-out option may default to on, so it counts as on. A
 * Render Backend leg with none runs nothing; test-runtime-e2e.mjs skips it.
 */
export function selectedSubLegs(options) {
  return RUNTIME_E2E_SUB_LEGS.filter((leg) => options[`include${leg}`] !== false)
}
