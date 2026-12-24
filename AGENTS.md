# AGENTS.md — waica

How to verify this repository and what never happens without a person. The product vision
is [DESIGN.md](./DESIGN.md). Code, comments, docs and commit messages are written in
English.

## What to read first

**Before your first code change of the session, read
[docs/coding-policies.md](./docs/coding-policies.md).** This holds for a one-line change
too: its MUST rules are followed while writing, not fixed afterwards.

Then read the matching row before you work on that part.

| When you are about to | Read |
|---|---|
| find which package owns something, or add a package | [docs/agents/packages.md](./docs/agents/packages.md) |
| run anything beyond the commands below, or use a flag | [docs/agents/commands.md](./docs/agents/commands.md) |
| touch CI, the browser or WebGPU setup, the benchmark or the release gate | [docs/agents/environments.md](./docs/agents/environments.md) |
| use a domain term or change a decision | [CONTEXT.md](./CONTEXT.md) and [docs/adr/](./docs/adr/) |
| publish | [.claude/skills/publish/SKILL.md](./.claude/skills/publish/SKILL.md) |

## Stack

TypeScript (tsc 7) end to end, in a pnpm monorepo (`pnpm@11.4.0`, Node `>=22.18`;
CI runs Node 22). Sixteen workspace projects: the root, eleven under `packages/` and
four under `examples/`. The engine is `packages/engine`; the editor, the MCP server and
the CLI sit on top of it.

Tests use Vitest 5 and happy-dom from the repository root; editor tests use Testing
Library under StrictMode.

## Commands

Every command runs from the repository root. A fresh clone or Git worktree needs
`pnpm install` first.

- `pnpm test <path>` runs one test file. `pnpm editor` and `pnpm dev` start Vite servers.
- Some MCP tests read built `dist` directories. A checkout without them needs no build; one
  with stale ones (you added an engine component, or merged) needs
  `pnpm --filter "@waica/archetype-*..." build`, not the whole `pnpm build`.
- `pnpm test:e2e` is the scripted browser e2e. It needs a system Chrome or Chromium (the
  benchmark host runs Chrome 157.0.8103.78) and takes minutes.

## Environments

Local only: there is no staging or production service, database, `.env` file or secret.
Pull request CI runs no WebGPU, on purpose (ADR 0054): do not add it back.

## How to verify

Each test runs once: locally what you touched, everything else in the pull request's CI.
A change to documentation alone runs nothing locally.

**Locally, before you push:**

1. `pnpm typecheck` and `pnpm lint`.
2. The tests of the files you touched, by path: `pnpm test <path>` (add `-t "<name>"` for
   one case). A bug fix still brings the test that fails without it.

**Leave to CI:** the full suite (`pnpm test` with no path), `pnpm build`, `pnpm test:dist`,
`pnpm test:desktop` and `pnpm test:e2e` (the scripted browser e2e). `scripts/ci-scope.mjs`
picks the jobs a pull request needs from the files it changes.

**When CI fails,** read the log and reproduce only the test that failed. The command for one
test of each part, the e2e and desktop legs included, is in
[docs/agents/commands.md](./docs/agents/commands.md#one-test-of-each-part).

**CI does not cover these. Check them locally when you touch that part, and say so in the
pull request:**

- WebGPU: `pnpm test:e2e --backend webgpu --group <group>` for a change to rendering,
  shadows or shaders (`--group shadows` also needs `--webgpu-shadows`). The WebGPU Release Gate runs it all on a real GPU before a tag
  (ADR 0053).
- Benchmark counters: `pnpm bench` on Linux, or the on-demand `bench.yml` workflow, for a
  change to batching, draw calls or the benchmark.
- How the editor or an example looks and responds: a live smoke, driven through its DEV hook.

Known limits:

- Pull request CI runs no WebGPU (ADR 0054): every pixel check there, shadows included,
  runs on WebGL2. A regression that only shows on WebGPU, or only on a real GPU (a driver
  path, a shader a GPU compiles differently, GPU memory), is caught by the WebGPU Release
  Gate before a tag (ADR 0053), not by a pull request's CI. To check a suspect branch, run
  `pnpm test:e2e --backend webgpu` locally.
- The editor's Safari and Firefox fallback (ADR 0048) is checked in Chrome with
  `showDirectoryPicker` removed before the page loads: no Safari or Firefox runs here or in CI.
- Game feel, art direction and anything on npm cannot be verified by a script.

## Code rules

- [docs/coding-policies.md](./docs/coding-policies.md) holds the coding policies.
  `pnpm lint` runs every MUST rule that names a lint rule at `error` and every SHOULD
  rule at `warn`, held by a per-file, per-rule ratchet
  (`packages/lint/lint-baseline.json`): a change may remove warnings, never add them.
  `packages/lint/README.md` maps each policy line to its rule.
- A new `@waica/engine` export goes in its area's barrel under `packages/engine/src/api/`
  (or `saves/index.ts`), which `index.ts` re-exports; `public-api.test.ts` fails on any
  export, value or type, added to `index.ts` itself. A new Game option is declared in
  `packages/engine/src/game-options.ts`.
- New lines in `packages/*/src` and `examples/*/src` `.ts` files (tests and `.d.ts`
  excepted) add no `any`, `as any`, `@ts-ignore`, `@ts-expect-error`, `export default`
  or `enum`.
- A package that adds a new `.ts` file under `src/` adds or changes a `.test.ts` in the
  same package.
- No `.ts` or `.tsx` file goes over 950 physical lines.
- New files under `src/`: `.ts` in kebab-case; `.tsx` in PascalCase or kebab-case.
- Editor `.tsx` files: at most 100 hex colors outside the stylesheet's tokens and at
  most 3 inline `style={{`. Colors belong in `packages/editor/src/styles.css`.

## Never without a person

- Publishing to npm. Pushing a `v*` tag publishes the seven packages; `pnpm release`
  refuses on purpose.
- Pushing to `main`. Work on a branch and open a pull request.
- Merging a pull request.
- Force-pushing, deleting or rewriting published Git history.
- Deploys, migrations of shared data and paid services. None exist today; if one
  appears, it needs a person too.
