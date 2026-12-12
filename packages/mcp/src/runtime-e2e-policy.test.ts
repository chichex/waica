import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

function selection(args: readonly string[]): unknown {
  const script = `
    import { runtimeE2eLegOptions, runtimeE2eRenderLegs } from './scripts/runtime-e2e-policy.mjs';
    const args = ${JSON.stringify(args)};
    console.log(JSON.stringify(runtimeE2eRenderLegs(args, 'linux', {}).map(({backend}) => ({backend,...runtimeE2eLegOptions(backend,args)}))));
  `
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
  }))
}

it('keeps both legacy backend legs but requires new shadow pixels only on WebGL2 by default', () => {
  expect(selection([])).toEqual([
    { backend: 'webgl2', includeShadows: true, includeEditorShadows: true },
    { backend: 'webgpu', includeShadows: false, includeEditorShadows: false },
  ])
})

it('explicitly enables the unchanged strict WebGPU shadow runtime and editor oracles on demand', () => {
  expect(selection(['--webgpu-shadows'])).toEqual([
    { backend: 'webgl2', includeShadows: true, includeEditorShadows: true },
    { backend: 'webgpu', includeShadows: true, includeEditorShadows: true },
  ])
})

it('accepts a leading pnpm argument separator without changing either backend leg', () => {
  expect(selection(['--'])).toEqual(selection([]))
  expect(selection(['--', '--webgpu-shadows'])).toEqual([
    { backend: 'webgl2', includeShadows: true, includeEditorShadows: true },
    { backend: 'webgpu', includeShadows: true, includeEditorShadows: true },
  ])
})

it('runs the same checks on the host GPU as on SwiftShader: --gpu moves the legs, not the policy (issue #304)', () => {
  expect(selection(['--gpu'])).toEqual(selection([]))
  expect(selection(['--', '--gpu', '--webgpu-shadows'])).toEqual(selection(['--webgpu-shadows']))
})

it('rejects mistyped requests instead of silently omitting the manual coverage', () => {
  expect(() => selection(['--webgpu-shadow'])).toThrow(/unknown runtime e2e argument/)
})

it.each([
  ['--', '--webgpu-shadow'],
  ['--webgpu-shadows', '--'],
  ['--', '--'],
  ['--', '--webgpu-shadows', '--unknown'],
])('rejects unknown arguments or separators outside the leading position: %j', (...args) => {
  expect(() => selection(args)).toThrow(/unknown runtime e2e argument/)
})

/** The Render Backend legs `pnpm test:e2e <args>` launches on Linux, by backend, or the error its arguments raise. */
function backendsFor(args: readonly string[]): unknown {
  const script = `
    import { runtimeE2eRenderLegs } from './scripts/runtime-e2e-policy.mjs';
    try {
      console.log(JSON.stringify(runtimeE2eRenderLegs(${JSON.stringify(args)}, 'linux', {}).map(({ backend }) => backend)));
    } catch (error) {
      console.log(JSON.stringify({ error: error.message }));
    }
  `
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
  }))
}

// ADR 0054: pull request CI runs the WebGL2 leg alone; the WebGPU Release Gate and a local run keep both.
it('runs both Render Backend legs unless --backend names one', () => {
  expect(backendsFor([])).toEqual(['webgl2', 'webgpu'])
  expect(backendsFor(['--backend', 'both'])).toEqual(['webgl2', 'webgpu'])
  expect(backendsFor(['--backend', 'webgl2'])).toEqual(['webgl2'])
  expect(backendsFor(['--backend', 'webgpu'])).toEqual(['webgpu'])
  expect(backendsFor(['--', '--backend', 'webgl2', '--group', 'editor'])).toEqual(['webgl2'])
  expect(backendsFor(['--gpu', '--backend', 'webgpu', '--webgpu-shadows'])).toEqual(['webgpu'])
})

it('keeps only the leg --backend names, with the shadow policy it has in a run of both', () => {
  expect(selection(['--backend', 'webgl2'])).toEqual([{ backend: 'webgl2', includeShadows: true, includeEditorShadows: true }])
  expect(selection(['--backend', 'webgpu'])).toEqual([{ backend: 'webgpu', includeShadows: false, includeEditorShadows: false }])
  expect(selection(['--backend', 'webgpu', '--webgpu-shadows'])).toEqual([{ backend: 'webgpu', includeShadows: true, includeEditorShadows: true }])
})

it.each([
  [['--backend'], /unknown runtime e2e Render Backend: undefined/],
  [['--backend', 'webgl'], /unknown runtime e2e Render Backend: webgl \(known: webgl2, webgpu, both\)/],
  [['--backend=webgl2'], /unknown runtime e2e argument: --backend=webgl2/],
  [['--backend', 'webgl2', '--backend', 'webgpu'], /--backend was given more than once/],
  [['--backend', 'webgl2', '--webgpu-shadows'], /--webgpu-shadows asks for WebGPU shadow pixels, but --backend webgl2 runs no WebGPU leg/],
  // The shadows group's only sub-leg runs on WebGPU with --webgpu-shadows alone: without it, this run would verify nothing and pass.
  [['--backend', 'webgpu', '--group', 'shadows'], /selects no sub-leg on the webgpu leg, so it would verify nothing/],
])('rejects a --backend request that runs no leg it names: %j', (args, error) => {
  expect(backendsFor(args)).toEqual({ error: expect.stringMatching(error) as unknown })
})
