# A release passes the WebGPU checks on the benchmark host's GPU

A Game draws through WebGPU first (ADR 0025), but CI has no GPU: its WebGPU leg runs on SwiftShader, a CPU implementation, in headless Chrome on Linux. So before a `vX.Y.Z` tag, a person runs the **WebGPU Release Gate** on `chichex-linux`, the benchmark host, at the commit being released: `pnpm test:e2e --gpu --webgpu-shadows` and `pnpm bench --backend=both --gpu --check`. Both draw on its NVIDIA GPU through ANGLE on Vulkan, and both fail rather than skip: a `--gpu` e2e leg that lands on a software renderer fails its preflight, and the benchmark rejects a backend fallback. The publish skill holds the steps.

The WebGPU leg CI does run was mostly blind until now, and that is fixed separately. Headless Linux Chrome starts its GPU process with neither GL nor Vulkan, so no shared image can hold a WebGPU canvas's swap chain texture (`Could not find SharedImageBackingFactory … WebgpuSwapChainTexture`). The first frame loses the device with "A valid external Instance reference no longer exists". From then on every WebGPU call is a silent no-op, which is issue #151's blank frames, and creating a mapped buffer throws issue #262's `RangeError … mappedAtCreation`. A raw WebGPU page with no three.js reproduces it on Chrome 157 and on CI's pinned Chrome for Testing 158.0.8127.88. Launching that leg with `--use-angle=vulkan --enable-features=Vulkan --use-vulkan=swiftshader` gives the GPU process Vulkan on SwiftShader, which Chrome ships with its own loader and ICD, and the canvas presents. The benchmark failed its first WebGPU scenario for the same reason. With `--gpu` it had a second cause: the headless compositor cannot create a Vulkan surface and falls back to software compositing, and the first page's adapter request, if it comes before that fallback, gets none and the Game falls back to WebGL2. `--gpu` now starts with `--disable-gpu-compositing`, the state the fallback reaches, so there is no race.

## Considered Options

**A self-hosted CI runner on `chichex-linux`** would put the GPU checks on every pull request. The repository is public, so a runner there runs code from fork pull requests on a personal machine that holds credentials and other work. GitHub's own guidance is not to use self-hosted runners on public repositories. Approval for outside contributors' workflows, a runner only for `push` to `main` and tags, or an ephemeral runner in a VM with GPU passthrough would narrow that, but each needs settings changes and upkeep, and the host is also shared with interactive work and benchmark runs. Not taken; it is the user's call.

**GitHub-hosted GPU runners** (Linux larger runners with an NVIDIA T4) need no machine of ours and isolate each job, but they are a paid service, billed per minute on top of the free minutes. Not taken without the user's decision. It would be the way to make the gate automatic.

**A third-party GPU CI service** has the same cost question and adds an outside account with access to the repository. Not taken.

**Keeping SwiftShader as the only WebGPU signal** was rejected: SwiftShader is one implementation on the CPU. A regression in a driver path, in a shader a real GPU compiles differently or in GPU memory behavior would not show there, and the benchmark's GPU numbers only exist on real hardware.

**A gate before every merge instead of before a release** was rejected for now: the host is one machine shared with other work, and the e2e takes minutes per leg. A release is where an unseen WebGPU regression reaches users.

## Consequences

A release has one manual step that only works on `chichex-linux` (or a host like it: Linux, a GPU with a Vulkan driver, system Chrome). From another machine, `pnpm bench:remote` runs the benchmark half there; the e2e half needs a shell on the host. If the host is down, the release waits or a person records why it went out without the gate.

CI's WebGPU leg now draws on SwiftShader, so the expected-blank exceptions of issue #151 are gone and its lighting, Post Effect, third-person and editor 3D pixels are asserted on both backends. CI still runs no WebGPU shadow pixels and no benchmark.

WebGPU benchmark baselines exist (`packages/bench/baselines/webgpu--*.json`), recorded on the host's GPU. Every counter equals the WebGL2 baseline of the same scenario: counters count draws, meshes, materials and entities, which do not depend on the backend. A counter that one day differs between backends is a finding to explain, not noise.
