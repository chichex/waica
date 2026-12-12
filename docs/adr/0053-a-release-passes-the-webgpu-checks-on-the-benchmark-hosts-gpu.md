# A release passes the WebGPU checks on the benchmark host's GPU

> Superseded in part by [ADR 0054](./0054-pull-request-ci-runs-the-browser-e2e-on-webgl2-only.md): pull request CI no longer runs the WebGPU leg or its shadow pixels; it runs the browser e2e on WebGL2 only, and before a tag WebGPU is checked by this Release Gate.

A Game draws through WebGPU first (ADR 0025), but CI has no GPU: its WebGPU leg runs on SwiftShader, a CPU implementation, in headless Chrome on Linux. So before a `vX.Y.Z` tag, a person runs the **WebGPU Release Gate** on `chichex-linux`, the benchmark host, at the release's merge commit:

- `VK_DRIVER_FILES=/usr/share/vulkan/icd.d/radeon_icd.json pnpm test:e2e --gpu --webgpu-shadows`: every e2e group, both Render Backends, on the host's AMD GPU (Mesa RADV).
- `pnpm bench --backend=both --gpu --check`: every benchmark counter, both backends, on its NVIDIA RTX 5070 Ti.

Both fail rather than skip. Before any Run Session, each `--gpu` e2e leg draws red on its backend and must see it in a page capture on a hardware renderer; the benchmark rejects a backend fallback and, with `--gpu`, any scenario that drew on a software renderer or one it cannot name. Counters do not depend on the renderer, so without that check a benchmark that landed on SwiftShader would match every baseline. The publish skill holds the steps.

The e2e and the benchmark use different GPUs of the same host because headless Chrome composites a page on a Vulkan headless surface. Mesa's RADV can present to one; NVIDIA's driver cannot, so Chrome falls back to software compositing and a WebGPU canvas drawn on the NVIDIA never reaches the compositor: a capture of it is white, while WebGL2 on the NVIDIA still shows. The benchmark reads no pixels, so it runs on the NVIDIA.

## Why CI's WebGPU leg was blind, and the fix

Headless Linux Chrome starts its GPU process with neither GL nor Vulkan, so no shared image can hold a WebGPU canvas's swap chain texture (`Could not find SharedImageBackingFactory … WebgpuSwapChainTexture`). The first frame loses the device with "A valid external Instance reference no longer exists". From then on every WebGPU call is a silent no-op: issue #151's blank frames. Creating a mapped buffer on the lost device throws issue #262's `RangeError … too large for the implementation when mappedAtCreation == true`. A raw WebGPU page with no three.js reproduces both on Chrome 157, on CI's pinned Chrome for Testing 158.0.8127.88 and on 160.0.8195.19. The WebGPU leg now launches with `--use-angle=swiftshader --enable-features=Vulkan --use-vulkan=swiftshader`. The GPU process then has Vulkan on SwiftShader, which Chrome ships, the page composites on it and the canvas presents. ANGLE must run on SwiftShader as well: `--use-angle=vulkan` worked on the benchmark host only because its own Vulkan drivers offered `VK_KHR_surface`; on a CI runner, which has no Vulkan driver, ANGLE failed to start and the GPU process exited, so the first CI run of this fix still lost the device. An Ubuntu 24.04 container with no Vulkan driver reproduces both. The benchmark failed its first WebGPU scenario for the same reason.

With `--gpu` the benchmark had a second cause: NVIDIA's failed surface makes the compositor fall back to software, and a first page that asks for a WebGPU adapter before that fallback gets none, so the Game fell back to WebGL2. The benchmark's `--gpu` now starts with `--disable-gpu-compositing`, the state the fallback reaches, so there is no race.

## Considered Options

**A self-hosted CI runner on `chichex-linux`** would put the GPU checks on every pull request. The repository is public, so a runner there runs code from fork pull requests on a personal machine that holds credentials and other work; GitHub advises self-hosted runners only for private repositories. Requiring approval for outside contributors' workflows, a runner reached only by `push` to `main` and tags, or an ephemeral runner in a VM with GPU passthrough would narrow the exposure. Each needs settings changes and upkeep, and the host also serves interactive work and benchmark runs. Not taken; it is the user's call.

**GitHub-hosted GPU runners** (Linux larger runners with an NVIDIA GPU) need no machine of ours and isolate each job. They are a paid service, billed per minute outside the free minutes, and headless Chrome there would likely meet the same NVIDIA compositing limit for WebGPU pixels. Not taken without the user's decision.

**A third-party GPU CI service** has the same cost question and adds an outside account with access to the repository. Not taken.

**Keeping SwiftShader as the only WebGPU signal** was rejected: it is one implementation on the CPU. A regression in a driver path, in a shader a GPU compiles differently or in GPU memory behavior would not show there.

**The e2e on the NVIDIA through a headed Chrome** (the desktop session's display, or an X server driven by the NVIDIA driver) would put pixels on the discrete GPU. It opens windows on a machine people use, or needs a display server set up for the gate. Not taken; the integrated GPU is a real GPU with a real driver.

**A gate before every merge instead of before a release** was rejected for now: the host is one machine shared with other work, and the e2e takes minutes per leg. A release is where an unseen WebGPU regression reaches users.

## Consequences

A release has one manual step that only works on `chichex-linux` or a host like it: Linux, system Chrome, and a Vulkan driver that composites a headless page (`VK_DRIVER_FILES` selects it). From another machine, `pnpm bench:remote` runs the benchmark half there; the e2e half needs a shell on the host. If the host is unavailable, the release waits, or the human decides to ship without the gate and the release PR says so.

CI's WebGPU leg now draws on SwiftShader, so issue #151's expected-blank exceptions are gone: its lighting, Post Effect, pixel-perfect, animation, third-person and editor 3D pixels, and the page errors of the editor and web-export legs, are asserted on both backends. CI also passes `--webgpu-shadows`, so shadow pixels are checked on WebGPU on every pull request. Issue #262's error was the same lost device. The Chrome pin stays: the runner image's own Chrome still changes without notice, and moving the pin waits for a WebGPU leg that passes on the new build. CI runs no benchmark.

WebGPU benchmark baselines exist (`packages/bench/baselines/webgpu--*.json`), recorded on the NVIDIA. Every counter equals the WebGL2 baseline of the same scenario. The counters count draws, meshes, geometries, materials, textures and entities, which do not depend on the backend; a counter that one day differs between backends is a finding to explain, not noise.
