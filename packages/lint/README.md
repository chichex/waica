# @waica/lint

Private ESLint toolchain for the waica monorepo. It is never published and is
not part of the seven-package release lockstep.

Run it from the repository root:

```sh
pnpm lint                                   # ESLint + SHOULD-warning ratchet
pnpm --filter @waica/lint lint -- --update-baseline   # rewrite lint-baseline.json
bash .omi/lint-changed.sh                   # only what changed against origin/main
```

`pnpm lint` lints `packages/*/src`, the benchmark's reference scenes
(`packages/bench/{indoor-room,night-forest}/src`), `examples/*/src` and `scripts/`. It exits
non-zero on any ESLint error, or when a file's warning count for a rule grows
past `lint-baseline.json`. Lower the baseline after removing warnings; never
raise it to make a change pass.

`.omi/lint-changed.sh` is the OMI Flow gate. It applies the same rules and
baseline to the files that differ from `origin/main`, uncommitted and new ones
included, out of those `pnpm lint` lints. A change under `packages/lint/`, to a
`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` or a `tsconfig*.json`
runs the full lint. It does not see an error a change causes in a file it left
alone (an exported type, a deleted module): `pnpm lint` in CI does.

## Why TypeScript 6.0 here

The repository builds and type-checks with TypeScript 7 (`tsc` 7.0.2), which
has no JavaScript compiler API. `typescript-eslint` needs that API and supports
`typescript >=4.8.4 <6.1.0`. This package therefore pins `typescript@6.0.3`
for ESLint's type-aware rules only; `pnpm typecheck` and `pnpm build` stay on
TypeScript 7. Drop the pin once `typescript-eslint` supports TypeScript 7.
ESLint stays on 9.x because `eslint-plugin-jsx-a11y` 6.10 supports ESLint up
to 9.

## Memory in CI

`typescript-eslint` switches to a "single run" when it sees `CI=true`, and in
that mode its project service held about 4 GB live against Node 22's 4.1 GB
default heap: pull request CI ran out of memory while the same lint passed
locally (measured on 2026-12-13 at commit c2015b7f: about 4.0 GB
with `CI=true`, 1.8 GB without). `eslint.config.mjs` sets
`disallowAutomaticSingleRunInference: true` so CI lints the way a local run
does. Do not raise Node's heap to get past a lint OOM; find what grew instead.

## Rule map

Every rule of `docs/coding-policies.md` whose gate names a lint rule maps to
the ESLint rule and severity below: MUST lines run at `error`, SHOULD lines at
`warn` under the ratchet. `Lnn` is the line in `docs/coding-policies.md`. The
representative file is where `packages/lint/src/config.test.ts` resolves the
config to check the severity.

| Policy | Level | ESLint rule | Severity | Representative file | Notes |
|---|---|---|---|---|---|
| L18 | SHOULD | `waica/soft-max-lines-per-function` | `warn` | `packages/engine/src/game.ts` | 40 logical lines; core rule under a second name |
| L23 | MUST | `max-lines-per-function` | `error` | `packages/engine/src/game.ts` | 60 logical lines |
| L25 | SHOULD | `complexity` | `warn` | `packages/engine/src/game.ts` | 10 |
| L26 | SHOULD | `max-depth` | `warn` | `packages/engine/src/game.ts` | 3 |
| L27 | SHOULD | `max-params` | `warn` | `packages/engine/src/game.ts` | 3 |
| L38 | SHOULD | `waica/soft-max-lines` | `warn` | `packages/engine/src/game.ts` | 300 logical lines |
| L40 | MUST | `max-lines` | `error` | `packages/engine/src/game.ts` | 600 logical lines |
| L64 | MUST | `@eslint-community/eslint-comments/require-description` | `error` | `packages/editor/src/editor/Viewport.tsx` | plus `reportUnusedDisableDirectives: "error"` |
| L81 | MUST | `@typescript-eslint/no-non-null-assertion` | `error` | `packages/engine/src/game.ts` | tests use `defined()` from `packages/engine/src/test-support.ts` |
| L82 | MUST | `@typescript-eslint/no-explicit-any` | `error` | `packages/engine/src/game.ts` | |
| L82 | MUST | `@typescript-eslint/no-unsafe-assignment` | `error` | `packages/engine/src/game.ts` | |
| L82 | MUST | `@typescript-eslint/no-unsafe-argument` | `error` | `packages/engine/src/game.ts` | |
| L82 | MUST | `@typescript-eslint/no-unsafe-call` | `error` | `packages/engine/src/game.ts` | |
| L82 | MUST | `@typescript-eslint/no-unsafe-member-access` | `error` | `packages/engine/src/game.ts` | |
| L82 | MUST | `@typescript-eslint/no-unsafe-return` | `error` | `packages/engine/src/game.ts` | |
| L83 | MUST | `no-restricted-syntax` | `error` | `packages/engine/src/game.ts` | forbids `as unknown as` and `JSON.parse(...) as T` (L81, L101) outside tests |
| L90 | MUST | `@typescript-eslint/switch-exhaustiveness-check` | `error` | `packages/engine/src/game.ts` | a `default` does not count as exhaustive for a union |
| L95 | MUST | `@typescript-eslint/no-unnecessary-type-parameters` | `error` | `packages/engine/src/game.ts` | |
| L96 | SHOULD | `@typescript-eslint/unified-signatures` | `warn` | `packages/engine/src/game.ts` | |
| L108 | MUST | `@typescript-eslint/no-floating-promises` | `error` | `packages/engine/src/game.ts` | `ignoreVoid: false` (L109) |
| L110 | MUST | `@typescript-eslint/no-misused-promises` | `error` | `packages/engine/src/game.ts` | |
| L116 | SHOULD | `@typescript-eslint/consistent-type-imports` | `warn` | `packages/engine/src/game.ts` | |
| L122 | SHOULD | `@typescript-eslint/require-await` | `warn` | `packages/engine/src/game.ts` | stands for every `recommendedTypeChecked` rule no policy line names |
| L124 | MUST | `@typescript-eslint/ban-ts-comment` | `error` | `packages/engine/src/game.ts` | `@ts-expect-error` allowed with a description |
| L143 | MUST | `react-hooks/purity` | `error` | `packages/editor/src/editor/Viewport.tsx` | |
| L143 | MUST | `react-hooks/refs` | `error` | `packages/editor/src/editor/Viewport.tsx` | |
| L144 | MUST | `react-hooks/immutability` | `error` | `packages/editor/src/editor/Viewport.tsx` | |
| L146 | MUST | `react-hooks/rules-of-hooks` | `error` | `packages/editor/src/editor/Viewport.tsx` | |
| L147 | MUST | `react-hooks/set-state-in-effect` | `error` | `packages/editor/src/editor/Viewport.tsx` | stands for the rest of the recommended preset |
| L163 | MUST | `react-hooks/exhaustive-deps` | `error` | `packages/editor/src/editor/Viewport.tsx` | |
| L170 | MUST | `react-hooks/static-components` | `error` | `packages/editor/src/editor/Viewport.tsx` | |
| L184 | MUST | `jsx-a11y/click-events-have-key-events` | `error` | `packages/editor/src/editor/Inspector.tsx` | |
| L184 | MUST | `jsx-a11y/no-static-element-interactions` | `error` | `packages/editor/src/editor/Inspector.tsx` | |
| L184 | MUST | `jsx-a11y/alt-text` | `error` | `packages/editor/src/editor/Inspector.tsx` | stands for the rest of the recommended preset |

Size and complexity rules are `warn` in test code (`*.test.ts(x)`, their
`test-*.ts(x)` support modules, `scripts/runtime-e2e.mjs`, `scripts/test-*.mjs`);
type and promise rules keep their production severity there, except L83's
`no-restricted-syntax`, which is off. `scripts/**/*.mjs` get JavaScript rules only,
without type information.
