import { defineConfig } from 'vite'

export default defineConfig({
  // One three for the whole bundle (ADR 0027), as in every other Vite config of the repo.
  resolve: { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
})
