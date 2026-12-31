# Commands

Every command runs from the repository root. A fresh clone or Git worktree needs
`pnpm install` first. Which of these run locally and which only in CI is in
[AGENTS.md](../../AGENTS.md#how-to-verify).

## One test of each part

| Part | Command |
|---|---|
| Engine | `pnpm test packages/engine/src/point-shadow.test.ts` |
| Behaviors | `pnpm test packages/behaviors/src/anchor-height.test.ts` |
| Archetypes | `pnpm test packages/archetype-topdown/src/controls.test.ts` |
| Editor | `pnpm test packages/editor/src/editor/ArtPicker.test.ts` |
| MCP server | `pnpm test packages/mcp/src/introspection.test.ts` |
| CLI | `pnpm test packages/cli/src/package.test.ts` |
| Lint, benchmark | `pnpm test packages/lint/src/ratchet.test.ts`, `pnpm test packages/bench/src/baseline.test.ts` |
| Examples | `pnpm test examples/topdown/src/example-archetype-sync.test.ts` |
| One case of any of them | add `-t "<part of its name>"` |
| Types of one package | `pnpm --filter @waica/engine typecheck` |
| A CI `test:e2e (<group>)` job | `pnpm test:e2e --backend webgl2 --group <group>`. It builds first; to run it again without a rebuild, `node scripts/test-runtime-e2e.mjs --backend webgl2 --group <group>`. |
| The CI `test:dist` job | `pnpm test:dist`; without a rebuild, `node scripts/test-dist.mjs` |
| A CI `test:desktop` job | `pnpm test:desktop --steam` (CI's Linux job adds `--cross`); without a rebuild, `node scripts/runtime-e2e-desktop.mjs --steam` |

## All commands

| Action | Command | Notes |
|---|---|---|
| Install | `pnpm install` | CI uses `pnpm install --frozen-lockfile`. |
| Typecheck | `pnpm typecheck` | `tsc --noEmit` in every workspace project. A few seconds. |
| Lint | `pnpm lint` | ESLint over `packages/*/src`, `packages/bench/{indoor-room,night-forest}/src`, `examples/*/src` and `scripts/`. Exit 0 means no errors and no new warnings against `packages/lint/lint-baseline.json`. About 20 s. |
| Unit and component tests | `pnpm test <path>` | Vitest, deterministic and network-free. With no path it is the full suite, which CI runs. |
| Build | `pnpm build` | Cleans and builds the libraries, the editor, the examples, the MCP server and the CLI. Vite's >500 kB chunk warnings are informational. |
| Published-package shape | `pnpm test:dist` | Builds, then checks source/dist parity, the packed packages, plain Node imports, the packed CLI over stdio and a packed browser Run Session. Needs system Chrome. |
| Scripted browser e2e | `pnpm test:e2e` | Builds, then drives the CLI over real MCP stdio and system Chrome, once per Render Backend (WebGL2 and WebGPU). `--backend webgl2\|webgpu\|both` runs one leg or both (the default; CI runs `webgl2`, ADR 0054). `--group <name>` (repeatable: `core`, `third-person`, `third-person-combat`, `third-person-respawn`, `shadows`, `editor`, `web-export`) runs part of it; `--webgpu-shadows` adds the strict WebGPU shadow suites. `--gpu` (Linux) runs the legs on the host's GPU instead of SwiftShader, and fails a leg that lands on a software renderer or whose frames do not reach a capture (`VK_DRIVER_FILES` selects the Vulkan driver; NVIDIA's cannot composite a headless page). A missing browser is a failure, never a skip. `WAICA_E2E_CHROME=<path>` drives that exact Chrome and never falls back to another (CI pins one, see [environments.md](./environments.md)). Minutes, not seconds. |
| Desktop export smoke | `pnpm test:desktop` | Exports two Projects with `waica export desktop` and drives the packaged app through Electron. `--cross` exports all three platforms, `--steam` adds the Steamworks leg. Needs the network for the Electron zips. |
| Editor | `pnpm editor` | Vite dev server; ready when its printed URL answers HTTP 200. |
| Examples | `pnpm dev`, `pnpm dev:topdown`, `pnpm dev:isometric`, `pnpm dev:third-person` | Platformer, top-down, isometric and third-person. Vite dev servers. |
| Benchmark | `pnpm bench` | Linux only (`--local` overrides the macOS refusal). `--backend=webgl2\|webgpu\|both`, `--check` compares counters with `packages/bench/baselines/`, `--update-baseline` rewrites them (both backends have baselines, and their counters are equal; `night-forest-1` has no WebGPU one until #432 closes its stage), `--gpu` renders on the host GPU. `--capture=<folder>` measures nothing and saves a screenshot of the indoor room and one of the night forest per backend ([README](../../packages/bench/README.md#capture-the-reference-scenes)). `--shadow-lights=<0 to 4>` measures the indoor room alone, with and without that limit of lights with shadows, and records nothing ([README](../../packages/bench/README.md#limit-the-lights-with-shadows-issue-458)). Not part of CI. |
| Benchmark on the Linux host | `WAICA_BENCH_HOST=chichex-linux pnpm bench:remote` | Same flags, except `--local`, `--capture` and `--shadow-lights`. Runs at the current commit, which must be pushed. |
| WebGPU Release Gate | `VK_DRIVER_FILES=/usr/share/vulkan/icd.d/radeon_icd.json pnpm test:e2e --gpu --webgpu-shadows` and `pnpm bench --backend=both --gpu --check` | On `chichex-linux`, in a fresh worktree of the release's merge commit, before the tag (ADR 0053): the e2e on its AMD GPU, the benchmark on its NVIDIA. Both must pass, and the benchmark cannot until `webgpu--night-forest-1` has a baseline: record it first with `pnpm bench --backend=webgpu --gpu --update-baseline`. A person runs it; the publish skill has the steps. |
| Release | push a `vX.Y.Z` tag | See [.claude/skills/publish/SKILL.md](../../.claude/skills/publish/SKILL.md). Never from a laptop: `pnpm release` refuses on purpose. A person does this. |

Practical notes:

- The MCP's `list_components` tests and the third-person `create_project` and
  `validate_project` tests read built `dist` directories when there are any, and compile
  the sources when there are none. After adding an engine component or merging, stale
  `dist`s fail them: `pnpm --filter "@waica/archetype-*..." build` rebuilds the engine,
  the behaviors and the four archetypes, which is all they read.
- One timing assertion can miss under full-suite load on a many-core machine without
  built `dist`s (`packages/mcp/src/project-component-process.test.ts`, whose 5 s deadline
  is the program's own; any other test has 20 s). It passes with built `dist`s and with
  `pnpm test --maxWorkers=4`, which is close to CI.
