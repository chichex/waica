---
name: publish
description: Release a new waica version to npm — the CLI (@waica/cli) plus six @waica libraries, which ship together on one version number. Bumps all seven, ships the bump through a PR whose CI runs the full verification, then tags the release so GitHub Actions publishes it via npm trusted publishing (no token, no 2FA prompt), and verifies the published packages end to end. Use whenever the user wants to publish, release or ship a new version, bump the package version, or says things like "publicá", "sacá una versión", "release the CLI", "ship 0.3.0" — even when they only mention npm or a version number loosely.
---

# Publish a new waica version

Releases seven packages on one version number: `@waica/cli` (packages/cli)
and six libraries generated projects install from — `@waica/engine`,
`@waica/behaviors`, `@waica/archetype-platformer`,
`@waica/archetype-topdown`, `@waica/archetype-isometric`,
`@waica/archetype-third-person`. The CLI bundles the
pre-built editor (`dist/editor`), the MCP server (`dist/mcp`) and vendored
copies of those same libraries, so a release ships `waica`, `waica mcp`, and
the packages `npm install` resolves inside a project the editor generated.

**They move in lockstep — one number, one tag, always all seven.** A generated
project depends on `^<that version>`, and the CLI's vendored copies claim it
too; publishing a subset puts a CLI on npm that disagrees with the registry.
`packages/cli/src/package.test.ts` fails if the nine workspace package versions ever diverge.

The npm publish itself runs in CI: pushing a `vX.Y.Z` tag triggers
`.github/workflows/publish.yml`, which publishes via npm trusted publishing
(OIDC) — no npm login, no 2FA, no token. The whole flow is yours; no step
needs the human's terminal.

One-time prerequisite (relevant if publishes 404): **each** of the seven
published packages must list a Trusted Publisher on npmjs.com for GitHub Actions with
repo `chichex/waica` and workflow `publish.yml`. This is configured per
package, not per scope — a new library added to the release needs its own.

## 0. Bootstrapping a package that has never been published

Skip this unless a package in the release set has no npm page yet. A Trusted
Publisher is configured on a package's settings page, which does not exist
until the package does — so the very first version of a brand-new package
goes out by hand, from the human's terminal, with their 2FA. Only they can do
it; this is the one step of the flow that is not yours.

Publish it at **the version already on `main`**, not the one being released.
Burning the current number on the bootstrap keeps the next release clean: CI
refuses to publish over an existing version, so a library hand-published at
the release version would abort the workflow before it reaches the CLI.

Hand it to the human one package at a time, in dependency order (engine,
behaviors, archetype-platformer, archetype-topdown, archetype-isometric,
archetype-third-person, then the CLI). Each
publish opens its own
browser authorization, so a loop just makes it harder to tell which one failed:

```sh
cd packages/<name> && pnpm publish --access public --no-git-checks
```

`pnpm publish` — not `npm publish` — because it rewrites `workspace:^` and
applies `publishConfig` on its own, leaving the checkout untouched. Do not
pass `--otp`: this account authorizes writes through the browser, and pnpm
needs a real TTY for that, so it cannot run through a tool call.

Verify each one landed (`npm view <pkg> version`) before the next. A library
skipped mid-sequence publishes a dependent that points at nothing — that
happened once with `@waica/behaviors`, and `@waica/archetype-platformer` sat
on npm for minutes declaring a dependency that did not exist.

**That check proves the version landed, not that the package works.** A
bootstrap pins its siblings at the version on `main` — the ones already on
npm, published before this cycle's work. If the new package imports anything
added to a sibling in the same cycle, the bootstrap is dead on arrival: the
dependency resolves, and its contents are older than the importer.
`@waica/archetype-isometric@0.7.0` shipped that way on 2026-08-22 and threw
`does not provide an export named 'ISO_PLAYER_ROLE'` on import, because the
`@waica/behaviors@0.7.0` it resolved predated `IsoMotor`. Checking that the
dependency exists is not enough; check that it exports what the new package
imports.

It is structural, not a mistake to avoid: the sibling only reaches npm at the
next release. Bootstrap anyway — the package page is the whole point, and it
is what the Trusted Publisher needs — then `npm deprecate <pkg>@<version>`
pointing at the release that will fix it. Never unpublish to tidy it up: that
deletes the page and the Trusted Publisher with it. The proof that the set
actually works is §5's generated-project install, after the release.

Then they configure the Trusted Publisher on each new package's npm settings
page (repo `chichex/waica`, workflow `publish.yml`). From the next release on,
every package goes out through CI and nobody touches a token again.

Done for all seven published packages: the first four on 2026-08-05,
`@waica/archetype-topdown` on 2026-08-21, `@waica/archetype-isometric` on
2026-08-22 and `@waica/archetype-third-person` on 2026-10-14 (bootstrapped at
0.28.0, deprecated in favor of 0.29.0, its Trusted Publisher set through the
npmjs.com settings page because `npm trust github` answered `E400`). Skip §0
unless the release set grows again. The `@waica` org exists and owns the scope, so no other account can publish `@waica/*` —
names do not need to be squatted to be safe.

## 1. Preconditions

- On `main`, clean tree, synced (`git fetch origin && git status`). A release
  must never include unmerged or local-only state.
- Compare `packages/cli/package.json` version with the published one
  (`npm view @waica/cli version`). They should match before bumping; if
  the local version is already ahead, a previous release half-finished
  (merged but never tagged/published) — skip to "Tag and watch" and release
  THAT version instead of bumping again.

## 2. Pick the version

Argument: `patch` | `minor` | `major` | an explicit `x.y.z`. Invoked bare,
ask which one. Bump all seven published packages to the same number, even the
ones nothing touched — that is what lockstep means:

```sh
for dir in cli engine behaviors archetype-platformer archetype-topdown archetype-isometric archetype-third-person editor mcp; do
  (cd "packages/$dir" && npm version X.Y.Z --no-git-tag-version)
done
```

That includes `@waica/editor` and `@waica/mcp`, which are `private` and never
reach npm. They ride inside the CLI, and the MCP server reports its own
manifest version in the handshake — a stale number there tells the host it is
driving a release it is not. One number for the whole repo, no exceptions.

Nothing else needs editing: the generated project's `@waica/*` range is read
from `packages/engine/package.json` at build time, not written down anywhere.

## 3. PR, CI, then the WebGPU gate

`AGENTS.md` forbids pushing to `main` directly and leaves the full suite to the
PR's CI. A bump touches every `package.json`, so CI runs every job on it:

1. `pnpm typecheck && pnpm lint && pnpm test packages/cli/src/package.test.ts`:
   the last one fails if the versions diverge. Green or stop.
2. Branch `release-vX.Y.Z`, commit the bump, push, `gh pr create`.
3. Wait for the PR's CI, all green or stop. Its `test:dist` job is the only one
   that proves the packed CLI still starts `waica mcp` over real stdio with its
   vendored `@waica` copies. Branch protection on `main` requires its checks, so
   an immediate `gh pr merge` fails with "the base branch policy prohibits
   the merge". Never bypass it with `--admin`:

   ```sh
   gh pr checks <N> --watch --fail-fast
   gh pr merge <N> --merge --delete-branch && git switch main && git pull --ff-only
   ```

4. **WebGPU Release Gate** (ADR 0053), on the merge commit, before the tag. Pull
   request CI runs no WebGPU (ADR 0054), so this is where WebGPU is checked: a
   person runs the WebGPU checks on a real GPU, on `chichex-linux`, the
   benchmark host. Run them in a fresh worktree of that commit there, never in
   `~/waica-bench` or a checkout with other work in it:

   ```sh
   set -e   # a failure stops here, before the next command can scroll it away
   git fetch origin
   git worktree add --detach ~/waica-gate-vX.Y.Z <merge-commit>
   cd ~/waica-gate-vX.Y.Z && pnpm install --frozen-lockfile
   # Every group, both legs on the AMD GPU (Mesa RADV), WebGPU shadow pixels included.
   VK_DRIVER_FILES=/usr/share/vulkan/icd.d/radeon_icd.json pnpm test:e2e --gpu --webgpu-shadows
   # Counters against the webgl2-- and webgpu-- baselines, on the NVIDIA RTX 5070 Ti.
   pnpm bench --backend=both --gpu --check
   # Only once both passed: a failed gate keeps its worktree for the fix.
   cd - && git worktree remove ~/waica-gate-vX.Y.Z
   ```

   Run the block in a subshell (`bash -c '…'`) or a fresh terminal, so that
   `set -e` ends the gate, not the shell you work in.

   Before the release PR, check that
   `packages/bench/baselines/webgpu--indoor-room-1.json` exists. It is left for
   the close of #432's stage, and without it the benchmark stops with `no
   baseline for webgpu--indoor-room-1` before it reports any other scenario's
   difference, so never pass that error off as a known one. If it is missing,
   record it on `chichex-linux`, restore the baselines git already has and commit
   the new file through a PR:

   ```sh
   pnpm bench --backend=webgpu --gpu --update-baseline
   git checkout -- packages/bench/baselines
   ```

   Both must pass. The e2e runs on the host's integrated AMD GPU because
   NVIDIA's driver cannot composite a headless page: a WebGPU canvas drawn on
   the NVIDIA never reaches a capture, so its pixel checks would read white.
   The benchmark reads no pixels and runs on the NVIDIA. `--gpu` is not a best
   effort: before any Run Session, each e2e leg draws red on its backend and
   must see it in a page capture on a hardware renderer, or it fails and says
   which driver to select; the benchmark rejects a backend fallback and, with
   `--gpu`, a scenario that drew on a software or unnamed renderer. Benchmark
   timings are informational (other work may load the host); counters are the
   gate. From another machine, the benchmark half runs
   there with `WAICA_BENCH_HOST=chichex-linux pnpm bench:remote --backend=both
   --gpu --check`; the e2e half needs a shell on the host. A failure blocks the
   tag: fix it in a new PR and run the gate again on the new merge commit. If
   the host is unavailable, the release waits, or the human decides to ship
   without the gate and the release PR says so.

## 4. Tag and watch

Never run `pnpm release`: it publishes every public package in the monorepo,
not just the CLI. Never tag an unmerged branch — the tag must point at the
merge commit on `main`.

```sh
git tag vX.Y.Z && git push origin vX.Y.Z
gh run watch --exit-status $(gh run list --workflow=publish.yml --limit 1 --json databaseId --jq '.[0].databaseId')
```

(If `gh run list` comes up empty, the run may not exist yet — retry after a
few seconds.) The workflow runs the typecheck, the tests and `test:dist` again, builds fresh, checks the tag
matches the package version, lowers the libraries' manifests with
`scripts/prepare-publish.mjs`, and publishes six libraries before the
CLI — in that order, so the CLI never lands pointing at versions npm does not
have yet.

Error decoder:

| Symptom | Meaning |
| --- | --- |
| `E404 Not Found - PUT …` from CI | NOT a missing package — the trusted publisher config on npmjs.com doesn't match this repo/workflow. Check WHICH package the failing step was publishing; each of the seven is configured separately. |
| `tag vX.Y.Z does not match packages/cli@…` | The tag was pushed on a commit whose package.json has a different version — usually a missing `git pull` after the merge. Delete the tag (`git push origin :refs/tags/vX.Y.Z`), sync, re-tag. |
| `403 … too similar to existing packages` | Only happens for NEW package names (it is why the CLI is scoped). Existing publishes never hit it. |
| `You cannot publish over the previously published versions` | A previous run published part of the set. npm never takes a version twice, so this one is unrecoverable at that number: bump the patch on all seven, re-run the flow from step 2, and release the new number. |
| The log printed `+ @waica/cli@X.Y.Z` but the version is absent from the registry (tarball 404, `latest` unchanged) for hours; the package page on npmjs.com shows the version with "Validating: Automated review hasn't finished. The version will remain unavailable until review completes." | npm's automated review is holding the version. It is published and nothing is wrong: do not re-tag, do not bump. Wait and poll `npm view @waica/cli@X.Y.Z version --prefer-online`. If it stays in Validating for many hours, contact npm support (https://www.npmjs.com/support). On 0.29.0 (2026-10-14) the CLI (~10 MB packed, 656 files) printed `+` at 01:04 UTC and appeared at 02:31 UTC; the libraries were not held. On 0.29.1 the CLI was not held, but two libraries lagged a few minutes. |

If the workflow failed **before any publish succeeded**, delete and re-push
the tag to re-trigger it — never re-run the job against a stale commit. If it
failed **after** one package went out, do not retry the tag; bump and re-release.

## 5. Verify like a real user

- All seven on the registry at the new version:

  ```sh
  for pkg in @waica/cli @waica/engine @waica/behaviors @waica/archetype-platformer @waica/archetype-topdown @waica/archetype-isometric @waica/archetype-third-person; do
    echo "$pkg $(npm view "$pkg" version --prefer-online)"
  done
  ```

  A package can lag the workflow by minutes: on 0.22.0 `@waica/cli` showed
  the old version for ~5 minutes after the log printed `+ @waica/cli@0.22.0`.
  If the log shows the `+` line, it is registry propagation, not a failed
  publish: poll `npm view <pkg>@X.Y.Z version --prefer-online` before the
  smokes. Never re-tag over it.
  A lag of hours with the package page showing "Validating" is npm's
  automated review holding the version (0.29.0's CLI, 01:04 to 02:31 UTC):
  see the decoder in step 4.
- Editor smoke, from a scratch directory (never the repo):
  `npx -y @waica/cli@latest --no-open --port 5401 &`, then
  `curl http://127.0.0.1:5401/__waica.json` → JSON reporting the new version.
- Clean up by port, not by the npx pid:
  `lsof -ti tcp:5401 | xargs kill`. Killing the npx wrapper orphans the
  actual server — one such orphan once survived for four days.
- MCP smoke, same scratch directory. This handshake needs no MCP SDK, and it
  also proves nothing pollutes stdout — any stray banner breaks the parse:

  ```sh
  printf '%s\n' \
    '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1.0.0"}}}' \
    '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
    '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' \
    | npx -y @waica/cli@latest mcp 2>/dev/null | head -2
  ```

  Expect two JSON-RPC replies: `serverInfo` for id 1, and the full tool list
  for id 2 (16 tools today — `packages/mcp/README.md` is the authority).
  A published CLI missing its bundled server answers on stderr instead
  (`bundled MCP server is missing`) and prints nothing here.

- **The one that matters: a generated project installs from npm.** This is the
  whole point of publishing the libraries, and nothing before this step proves
  it — the repository's tests always resolve `@waica/*` from the workspace. Do it in
  a scratch directory, never the repo (a project inside the repo would resolve
  through the workspace and pass while npm is broken):

  ```sh
  cd "$(mktemp -d)" && npx -y @waica/cli@latest mcp <<'EOF' >/dev/null
  {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1.0.0"}}}
  {"jsonrpc":"2.0","method":"notifications/initialized"}
  {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_project","arguments":{"project_path":"REPLACE_WITH_ABSOLUTE_PATH/smoke-game"}}}
  EOF
  cd smoke-game && npm install && npm run build
  ```

  `npm install` resolving the project's three `@waica/*` dependencies (engine,
  behaviors and its archetype) is the acceptance signal; `npm run build` then
  proves the published dists actually compile a project. A 404 here means a
  library did not publish — check step 4's decoder.

## 6. Report

Old → new version, PR link, workflow run link, the WebGPU Release Gate result
(commit, Chrome version and the GPU the preflight reported), and the verification
evidence.
