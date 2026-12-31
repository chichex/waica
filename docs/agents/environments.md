# Environments

- **Local only.** There is no staging or production service, database, queue, `.env`
  file or secret. `import.meta.env.DEV` (from Vite) is the only environment lookup.
- **Browser.** `pnpm test:e2e` and the browser leg of `pnpm test:dist` need a system
  Google Chrome or Chromium from the fixed macOS/Linux list in
  `scripts/runtime-e2e.mjs`; `playwright-core` downloads none. The `web-export` group
  also unpacks its zips with the system `unzip`.
  On Linux the WebGPU leg launches with Vulkan on SwiftShader
  (`scripts/runtime-e2e-render-legs.mjs`): without it headless Chrome lost the WebGPU
  device at the first canvas frame, which blanked frames (issue #151) and broke mapped
  buffers (issue #262). CI's `test:e2e` jobs drive a pinned Chrome for Testing
  (158.0.8127.88) through `WAICA_E2E_CHROME`, on the WebGL2 leg alone, because the
  runner image's own Chrome changes without notice. Move the pin (in
  `.github/workflows/ci.yml`) only after CI's e2e passes on the new build.
- **DEV hooks.** In DEV the examples expose `window.__waica.game` and the editor exposes
  `window.__waicaEditor` (`openMemoryProject`, `readText`, `viewportGame`,
  `viewportPick`) for browser-driven checks. Production builds drop them.
- **Benchmark host.** `chichex-linux`, reached over SSH in batch mode: Linux x86_64,
  8 cores, Chrome 157.0.8103.78, an NVIDIA RTX 5070 Ti and the CPU's AMD GPU (Mesa RADV),
  pnpm in `~/.local/bin`. It renders on SwiftShader by default and reaches a GPU with
  `--gpu`: `pnpm bench` the NVIDIA, `pnpm test:e2e` the AMD under
  `VK_DRIVER_FILES=/usr/share/vulkan/icd.d/radeon_icd.json` (NVIDIA's driver cannot
  composite a headless page, so WebGPU frames drawn there never reach a capture). `pnpm bench:remote`
  runs in its dedicated clone `~/waica-bench`, never in other checkouts. The committed
  baselines come from there. It runs the WebGPU Release Gate (ADR 0053). It is not a CI
  runner: the repository is public, and a self-hosted runner would run fork pull requests here.
- **CI.** `.github/workflows/ci.yml` runs on every pull request against `main` (Ubuntu,
  Node 22): typecheck, lint and tests; `test:dist` and `pnpm audit --audit-level high`;
  `test:e2e --backend webgl2` as one job per group; `test:desktop` on Ubuntu, Windows
  and macOS. Its `changes` job picks which of them a pull request needs
  (`scripts/ci-scope.mjs`): a file no rule there names runs everything, and a pull
  request of documentation alone runs only the tests that read the changed document. A
  new package, script or e2e group needs a look at those rules. `verify` is the required
  check: red unless every picked job passed. A pull request whose base is not `main`
  runs none of it, and nothing runs again on the push to `main`, whose tree the pull
  request already tested. `publish.yml` runs only on release tags, and repeats the
  typecheck, the tests and `test:dist` there, because npm never takes a version back. `claude-review.yml` is an on-demand review. Dependabot proposes npm and Actions
  updates weekly.
- **CI does not test WebGPU, on purpose.** Headless WebGPU without a real GPU is flaky
  by nature: on the runner's SwiftShader the WebGPU leg failed with no GPU cause and held
  up merges. Do not add WebGPU legs or WebGPU-only checks back to pull request CI;
  WebGPU is checked by the WebGPU Release Gate before a tag (ADR 0053, ADR 0054).
- **Git.** Default branch `main`, remote `origin` = `github.com/chichex/waica`. Pull
  requests land as merge commits and merged branches are deleted.
