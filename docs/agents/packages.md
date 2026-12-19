# Packages

TypeScript (tsc 7) end to end, in a pnpm monorepo (`pnpm@11.4.0`, Node `>=22.18`;
CI runs Node 22). Sixteen workspace projects: the root, eleven under `packages/` and
four under `examples/`.

| Package | What it is |
|---|---|
| `packages/engine` | The engine: entities and components, fixed 1/60 s Simulation Steps, scenes, collisions and physics (Rapier in 3D, loaded on demand), state machines, animation, audio, input, the Runtime Bridge and rendering through three.js `WebGPURenderer` (WebGPU, with a WebGL2 fallback). |
| `packages/behaviors` | Motors, roles, combat, interaction, grid navigation, point-and-click, checkpoints. |
| `packages/archetype-{platformer,topdown,isometric,third-person}` | The four archetypes: manifest, prefabs, controls, art and demo scene. |
| `packages/editor` | The browser editor (React 19, Vite, Monaco). Owns the project template. |
| `packages/mcp` | A stdio MCP server: file tools (create, introspect, validate, scaffold, configure desktop) and browser-backed Run Session tools. `src/known-archetypes.ts` lists the archetypes it bundles; a Project's third-party archetype loads from its own `node_modules` (ADR 0051). |
| `packages/cli` | The `waica` binary (`@waica/cli`): serves the editor (and, as `waica <folder>`, that folder's files for it, so Safari and Firefox edit a real Project; ADR 0048), bundles the MCP server and the public libraries, `waica export web` builds a Project for itch.io or any static host ([guide](../web-export.md)), and `waica export desktop` packages a Project as an unsigned Electron app ([guide](../desktop-export.md)). |
| `packages/lint` | Private ESLint 9 toolchain, on a lint-only TypeScript 6. Never published. |
| `packages/bench` | Private render and spawn benchmark. Never published. |
| `examples/*` | One Vite example per archetype. |
| `templates/archetype` | The template for a third-party archetype package (`waica-archetype-arena`, plain ES modules), outside the workspace and never published; the tests and the `editor` e2e group load it as the third-party fixture ([guide](../archetype-packages.md)). |

Seven packages publish together at one version: `@waica/cli`, `@waica/engine`,
`@waica/behaviors` and the four `@waica/archetype-*`. `@waica/editor` and `@waica/mcp`
are private and carry the same version because they ship inside the CLI.

Tests use Vitest 5 and happy-dom from the repository root; editor tests use Testing
Library under StrictMode.
