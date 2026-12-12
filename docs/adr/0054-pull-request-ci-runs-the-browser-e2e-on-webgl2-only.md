# Pull request CI runs the browser e2e on WebGL2 only

Pull request CI does not test WebGPU, on purpose: headless WebGPU without a real GPU is flaky by nature. Each `test:e2e` job runs its group on the WebGL2 leg alone, `pnpm test:e2e --backend webgl2 --group <group>`, with WebGL2's shadow pixels and without `--webgpu-shadows`. WebGPU legs and WebGPU-only checks do not go back into CI. WebGPU is checked by the WebGPU Release Gate on the benchmark host's GPU before a tag (ADR 0053), which this decision leaves as it is. This replaces the part of ADR 0053 that ran the WebGPU leg, and its shadow pixels, in every pull request's CI.

## Why

CI has no GPU. Its WebGPU leg draws on SwiftShader, a CPU implementation of Vulkan inside headless Chrome, so it never checked a GPU: ADR 0053 already sends a regression that only shows on a real GPU (a driver path, a shader a GPU compiles differently, GPU memory) to the Release Gate. What the leg did add was failures no GPU explains. Getting it to draw at all took issue #151's blank frames, issue #262's mapped-buffer error and issue #304's Vulkan switches. After #333 (issue #297, the 3D Prefab Stage) the `test:e2e (editor)` job failed in 5 of 6 attempts on #330 and in 1 of 2 on #331, whose tree was the same as `main`'s, and every failure was on the WebGPU leg: the Prefab Stage's icon check ("the stage shows no scene camera icon", one icon where none was expected) and the click on the Knight ("a click on the Knight must show the Player in the Inspector"). Neither failure was reproduced on a local machine. For several sessions those reruns held up merges.

The cause was not established. A reading that was not confirmed: before its first frame a Game draws nothing and runs no editor sync (ADR 0025), WebGPU's renderer initialization on SwiftShader can outlast the load of a glb the browser already holds, and the e2e then reads the stage, or clicks, before that first frame.

## The option

`pnpm test:e2e` takes `--backend webgl2|webgpu|both` (`scripts/runtime-e2e-policy.mjs`). `both` is the default, so a local run and the Release Gate (`pnpm test:e2e --gpu --webgpu-shadows`) run both legs as before. `webgl2` or `webgpu` runs that leg alone. A request that names no leg it could run is refused instead of running less: an unknown backend, `--backend` given twice, `--webgpu-shadows` with `--backend webgl2`, and a selection whose every leg runs no sub-leg (the shadows group with `--backend webgpu` and no `--webgpu-shadows`), which would otherwise pass having verified nothing. No WebGPU leg, check or switch was removed: the WebGPU leg runs in the Release Gate and wherever a person asks for it.

## Considered Options

**Fixing each WebGPU flake as it shows** keeps the leg in CI. Each fix makes a CPU renderer pass, not a GPU, and the next check the leg gains can fail the same way; meanwhile every pull request waits on it.

**Keeping the WebGPU leg in CI as an optional job** (allowed to fail) keeps its minutes and its red, which people learn to skip, and tells nothing a person would act on.

**A GPU in CI**, a self-hosted runner on the benchmark host or a paid GPU runner, is weighed in ADR 0053 and was not taken there; nothing here changes that.

## Consequences

A regression that only shows on WebGPU can reach `main` and is caught by the Release Gate before the tag, not by the pull request. A person who suspects one runs `pnpm test:e2e --backend webgpu --group <group>` on the branch. The third-person pose hash is no longer compared across Render Backends in CI (issue #166 CA-18): a run of one leg says so, and the comparison runs in the Release Gate and in any local run of both legs. WebGPU's shadow pixels, which ADR 0053 added to CI, are checked by the Release Gate, and by a local run that asks for them. CI keeps its pinned Chrome for Testing, which now only its WebGL2 leg drives: the pin moves once CI's e2e passes on the new build. The Release Gate drives the benchmark host's own Chrome. AGENTS.md states the rule as one of its Environments entries, where every agent working in the repository reads it, and `packages/mcp/src/runtime-e2e-groups.test.ts` holds CI's e2e command to the WebGL2 leg.
