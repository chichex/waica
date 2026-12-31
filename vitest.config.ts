import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // A checked-in .glb fixture is an asset a test imports with `?inline`.
  assetsInclude: ['**/*.glb'],
  // One three for the whole module graph (ADR 0027): addons such as GLTFLoader
  // import 'three', the engine draws with 'three/webgpu'. Only the bare
  // specifier is redirected; three/webgpu, three/tsl and three/addons/* stay.
  resolve: {
    alias: [
      { find: /^three$/, replacement: 'three/webgpu' },
      // templates/archetype, the third-party archetype package the tests load
      // (issue #303), sits outside every workspace package: its @waica imports
      // reach the workspace sources, as a Project's reach its installed copies.
      { find: /^@waica\/(engine|behaviors)$/, replacement: fileURLToPath(new URL('./packages/$1/src/index.ts', import.meta.url)) },
    ],
  },
  test: {
    // Every vi.spyOn/vi.fn is restored after each test, so no mock leaks
    // across tests (coding policies, node section: restore mocks).
    restoreMocks: true,
    // Vitest's default of 5 s is too close for CI: under the full suite's load,
    // tests that take about a second on their own have passed it (an editor
    // rename, the 1 MiB lighting snapshot). A test that hangs still fails.
    testTimeout: 20_000,
    // The example's src/components/* is the canonical "project code" the
    // toolkit exists for: it is an acceptance case, so it gets guarded too.
    include: [
      'packages/**/src/**/*.test.ts',
      'packages/**/src/**/*.test.tsx',
      'examples/**/src/**/*.test.ts',
    ],
  },
})
