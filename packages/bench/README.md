# Render benchmarks

Run from the repository root with installed workspace dependencies and system Chrome.
This private package is never published. Counters are gates; median/p95, GC and the
16.6 ms frame-budget verdict are informational, not a promise of 60 FPS.

```sh
pnpm bench --backend=webgl2 --update-baseline
pnpm bench --backend=webgl2 --check
pnpm bench --backend=webgpu --update-baseline
pnpm bench --backend=webgpu --check
pnpm bench --backend=both --check
```

Without a selector, browser backend selection remains automatic. `--gpu` chooses
hardware access through ANGLE/Vulkan; it is **not** a backend selector. A requested
backend must match the actual renderer, never a fallback. With `--gpu`, a scenario
that drew on a software renderer (SwiftShader, llvmpipe) or on one the page cannot
name fails the run: counters do not depend on the renderer, so it would otherwise
match every baseline. macOS needs `--local`.
`pnpm bench --backend=both --gpu --check` on `chichex-linux` is half of the WebGPU
Release Gate (ADR 0053; the publish skill has the steps).
Remote runs forward backend selection:

```sh
WAICA_BENCH_HOST=chichex-linux pnpm bench:remote --backend=webgl2 --check
```

Remote execution requires a pushed SHA, unattended SSH and its dedicated clone;
it never modifies another remote checkout. An inaccessible host is not a pass.

A run also prints the triangles of the last frame of each scenario, the ones of its shadow maps
included. They are information too: `--check` does not compare them.

A run prints how many seconds each scenario took, loading and warmup included: that whole
time is what the five-minute limit per scenario counts, and the frame times do not show it.

## Capture the reference scenes

```sh
pnpm bench --capture=before --backend=webgl2
```

This measures no sweep: it saves `before/indoor-room-webgl2.png` and
`before/night-forest-webgl2.png`, a 1280×720 image of the
[indoor room](#indoor-room-issue-435) and one of the
[night forest](#night-forest-issue-475), and prints their paths. `--backend=webgpu` and
`--backend=both` name the files after the backend that drew them. The page runs the frames
a measurement runs and stops on the last one, so the camera and the Knight's pose are
the same every time: capture once before a change to the picture and once after, each
in its own folder. A relative folder starts where you call pnpm.

A fallback to another backend or an error in the page fails the capture. It draws on
the software renderer and does not combine with `--check`, `--update-baseline` or
`--gpu`, which turns off the compositing a screenshot goes through. macOS needs
`--local`. `bench:remote` rejects it: the image would stay on the host.

## Limit the lights with shadows (issue #458)

```sh
pnpm bench --shadow-lights=2 --backend=webgpu --gpu
```

This measures no sweep and records nothing. It draws the [indoor room](#indoor-room-issue-435)
on a 1920×1080 canvas and prints the median and p95 of the same frames twice, on one page:
without a limit, and with `game.shadows.maxLights` set live to the number given (0 to 4).
The room's scene is not touched, so it stays comparable with every other measurement of
#432. Then it makes a light without a shadow win a turn and prints the longest frame of the
change and how many shader programs three built during it, counting one that is freed and
built again: 0 means that a turn builds no shader. Each frame is timed until the GPU has
finished it.

The first line names the device that drew: check it before you read the times. Without
`--gpu` it is SwiftShader. On a host with two GPUs, `VK_DRIVER_FILES` picks one, for example
`VK_DRIVER_FILES=/usr/share/vulkan/icd.d/radeon_icd.json` for an AMD one. It does not combine
with `--check`, `--update-baseline` or `--capture`, and `bench:remote` rejects it.
[ADR 0067](../../docs/adr/0067-a-3d-scene-caps-how-many-lights-cast-shadows.md) has the
times the limit was decided with, the room's and the demo's.

### The third-person demo

The demo is a game, not a scenario, so it is measured in its own page. Start it with
`pnpm dev:third-person` and open the URL it prints in a Chrome of its own, without vsync, which
would hide any time below the screen's refresh:

```sh
VK_DRIVER_FILES=/usr/share/vulkan/icd.d/radeon_icd.json google-chrome-stable \
  --user-data-dir=/tmp/waica-demo --enable-unsafe-webgpu --enable-features=Vulkan \
  --ignore-gpu-blocklist --disable-frame-rate-limit --disable-gpu-vsync \
  --force-device-scale-factor=1 <the URL>
```

Once the courtyard shows, paste this in its console and leave the window in front. It pauses
the game, so every run draws the same picture from the first camera, and prints the median of
300 frames without a limit, with 2 lights and with 1, twice:

```js
{
  const { game } = window.__waica
  if (game.backend !== 'webgpu') throw new Error(`drawn on ${game.backend}`)
  const canvas = document.querySelector('#game')
  Object.assign(canvas.style, { width: '1920px', height: '1080px' })
  game.simulate = false
  const frame = () => new Promise(requestAnimationFrame)
  const median = async () => {
    for (let warmup = 0; warmup < 120; warmup += 1) await frame()
    const times = []
    let last = performance.now()
    for (let count = 0; count < 300; count += 1) {
      await frame()
      const now = performance.now()
      times.push(now - last)
      last = now
    }
    return times.sort((a, b) => a - b)[150]
  }
  for (const run of [1, 2]) {
    for (const lights of [null, 2, 1]) {
      game.shadows.maxLights = lights
      const ms = await median()
      console.log(`run ${run}, maxLights ${lights}: ${ms.toFixed(2)} ms at ${canvas.width}x${canvas.height}`)
    }
  }
}
```

## Depth of field (issue #507)

Measured at the close of its stage (0.38.0) on an integrated AMD GPU (RADV), Chrome 157, at
1920×1080, with other work running on the host. Median ms per frame, without and with
`depthOfField: {}`:

| Scene | Render Backend | Without | With |
|---|---|---|---|
| `indoor-room-1`, no limit of lights | WebGPU | 29.0 | 37.5 |
| `indoor-room-1`, no limit of lights | WebGL2 | 36.4 | 43.4 |
| Night forest | WebGPU | 21.9 | 25.9 |
| Night forest | WebGL2 | 22.2 | 31.2 |

The room is one run of each, as below; its p95 moved with the load of the host and is not
compared. The forest is the mean time between frames on its own page, two rounds. To repeat
the room, measure `indoor-room-1` on an integrated GPU,
at an effective 1920×1080, using two runs from the same commit:

```sh
pnpm bench --backend=both --gpu --shadow-lights=1
```

Run it first unchanged. For the second run, add only `game.post.depthOfField = {}`
for `indoor-room-1` in [`src/page/harness.ts`](src/page/harness.ts), after
`prepareScenarioGame` and before the first `game.start()` in `runScenario`. Compare
only the initial, unlimited-shadow measurement window, not the later light-limit
probe. For each backend, record the GPU and effective resolution, median and p95 in ms
for the same frames, and the differences (on minus off). Confirm both backends use the
integrated GPU, not a discrete GPU or SwiftShader. Do not update the counter baselines.
The comparison measures the net cost of enabling the effect, including any loss of MSAA
where the backend cannot resolve multisampled depth. If it is expensive, report the
measured cost and recommend suitable hardware or selective use, such as cut-scenes.

## Shadow workloads

The historical 17 workloads remain, plus sixteen paired shadow cases: 50/200 casters,
one Sun / one PointLight / four PointLights / one SpotLight, each with an Off control that preserves
the exact lights, illumination, content, camera and input. At least one caster is
an animated glTF. Medium/40 is the active configuration; Sun maps 2048², Spot 1024²
(one perspective view) and Point 512² per face. Five render-only warmup frames stay outside the measured window of
60 GPU-synchronized Simulation Steps. Results carry the actual backend/adapter,
quality, lights and casters. Pair timing deltas are informational.

PointLight may render six shadow views. Four points plus Sun can add 25 in a public
scene that sets no `render.shadows.maxLights`; nothing caps them by itself, and there is
no FPS-based degradation. Shadow reach is
finite and radial for points, without truncating illumination. Existing 3D scenes
now default to active shadows. Historical falling-boxes/skinned-characters fixtures
explicitly use Off to preserve their physics/animation-only intent; public scenes
are not disabled to preserve a benchmark.

### Navigation movers (issue #500)

`navigation-movers-20` wakes ten Chasers and ten Patrols together in a room where
partitions force detours. Five render-only warmup frames precede the fixed window
of 20 measured frames, starting on the step all 20 first request Routes. The runner
prints the **worst activation frame** in milliseconds. Compare that maximum before
and after scheduling on the same host, Render Backend, and window. This is one GPU-
synchronized Simulation Step per frame, not a bound on a game frame that runs up
to six steps. A frame in which the batch drops to two followers can also run the
remaining eligible searches together in one of those steps.

Measured on the Linux host with `pnpm bench --gpu` (WebGL2, two runs each): with the
budget lifted, so that all twenty plan in the step they ask as before #500, the worst
frame took 62.0 and 62.9 ms; with the default budget, 43.3 and 44.6 ms. The frames
after it take 1 to 4 ms either way. What is left in that first frame is not navigation:
it is the first Simulation Step of the scene. A search in this small room costs about
a millisecond; at a `Chaser` range of 30 it costs about 24 (issue #432), and twenty of
those in one step were the hitch.

## Evidence and baseline identity

Baselines are keyed by **backend and scenario**; a WebGPU run never overwrites or
compares against WebGL2. Historical scenario-only files are preserved and usable
only when their embedded backend matches. Complete unique matrices are mandatory.
Do not rewrite a differing baseline before explaining its counter delta.

Resource evidence must observe actual renderer memory and native shadow storage,
not only scene meshes/materials. Repeated equivalent checkpoints are taken after
warmup on the same Game/renderer across ten Off/On, resize and scene-swap cycles,
before renderer disposal resets its counters. Stable internal caches are allowed;
retained growth and outgoing-owner shadow storage are not.

All native memory values remain in the JSON. Three 0.186's `programsSize` is
`program.code.length`, including generated variable names, not GPU allocation
bytes. It and its contribution to `total` are reported rather than mistaken for
a retained GPU leak. Actual program counts and all texture, target, buffer,
geometry and non-source storage counters must match equivalent checkpoints.
The original real leak (program count 19→21) was corrected by retiring clone-local
Object3D render state, without disposing cached glTF geometry/materials.

### Spot pair (issue #204)

`shadows-spot-{off,on}-{50,200}` reuse the Sun and Point pairs' casters, receiver,
camera and ambient light; only the light differs: one SpotLight at (0, 10, 0)
pointing down, angle 55°, distance 30, whose cone and shadow range (the lower of
`distance` and the scene's 40, measured along the cone's axis) cover every caster.
WebGL2 counters at Medium: 101 and 401 draw calls with 50 and 200 casters, one
shadow view over the 51 and 201 meshes, against 51 and 201 with shadows Off. The
baselines were recorded with `pnpm bench --backend=webgl2 --update-baseline`, then
`--check` matched every counter in a second run of the same commit.

### Blended characters (issue #205)

`blended-characters-{50,200}` reuse skinned-characters' scene (the same rig, shadows
Off). Each Animator plays a 1D blend of the rig's idle, walk and jump clips on
`speed` (points at 0, 1 and 2, no smoothing). The characters take speeds 0.5, 1 and
1.5 in turn, set on the first step, so the blend mixes from step 2 on. Their counters
are skinned-characters': 50 and 200 draw calls and meshes, one geometry and one
material. The WebGL2 baselines were recorded on `chichex-linux` with
`pnpm bench:remote --backend=webgl2 --update-baseline` at `e7c0f87` (Chrome
150.0.7871.186, SwiftShader). With them the sweep had 35 scenarios: the 17
historical, the 16 shadow cases and these two.

### Solid movers (issue #397)

`solid-movers-{10,500}` are the 2D movement workload: four `DynamicBody` walkers on a
floor and two platforms that `moveSolid` moves on every step, among 10 or 500 still
Solids. The floor is the only still one the movers touch; the rest stand far away.
The movers do the same work in both, so their timings should be close: the gap is what
a step pays for Solids nobody is near (ADR 0065). `moveSolid` still looks for riders in
every entity of the scene, so part of that gap is its own. Only the entity counts differ
between their counters. With them the sweep had 37 scenarios.

Their baselines were recorded on `chichex-linux` with `pnpm bench:remote
--update-baseline`, once per backend, at `ad0f807a` (Chrome 157.0.8103.78,
SwiftShader). Every other scenario's counters matched the committed baselines in both
runs. Median and p95 with 10 and with 500 Solids: 0.9/1.8 ms and 1.1/2.0 ms on WebGL2,
4.4/7.7 ms and 4.4/6.6 ms on WebGPU. A WebGL2 run of `main` before the change
(`cc900126`) showed the 35 older scenarios faster in some and slower in others, with
no pattern beyond the noise between runs.

### Indoor room (issue #435)

`indoor-room-1` is the indoor reference scene of #432, the "before" and "after" of its
image improvements: a closed 16 × 12 room of 224,928 triangles, four warm PointLights
with shadows, wood and metal props and one animated Knight. The scene is a Waica
Project, [`indoor-room/`](./indoor-room), and the scenario measures that Project's own
scene and registry over the shadow workloads' frames. With it the sweep has 38
scenarios. To open the room in a browser:

```sh
pnpm --filter @waica/bench exec vite indoor-room
```

Its art is the third-person archetype's, by uri, plus three glbs that
`pnpm --filter @waica/bench room-art` generates
([`ATTRIBUTION.md`](./indoor-room/ATTRIBUTION.md)). The triangle count comes from
repeating them, and `src/page/indoor-room.test.ts` keeps it within 5% of 225,000. The
engine has no environment map today, so the metal reflects only the lights and looks
dark elsewhere: that is the "before" #432 improves.

The WebGL2 baseline was recorded with `pnpm bench --backend=webgl2 --update-baseline`
(Linux, eight CPUs, Chrome 157.0.8103.78, SwiftShader) from the working tree of this
change, so its `commit` is the parent, `8597bd9e`. The other baselines were then
restored from git, and `--check` matched all 38. Its counters: 658 draw calls, 122
meshes, 26 geometries, 16 materials and 8 textures.

Its timings are information and have no target. A PointLight draws up to six shadow
views, so without a GPU a frame takes hundreds of milliseconds: the median was 438 ms
in the recording, with other work on the host, and 282 ms in the check. Read them as an
order of magnitude. If a run ever nears the five-minute limit per scenario, shorten the
reach of the lights.

Its WebGPU baseline was recorded when #432's first stage closed, on `chichex-linux` with
`pnpm bench --backend=webgpu --gpu --update-baseline` (NVIDIA RTX 5070 Ti), restoring
the other baselines from git; `pnpm bench --backend=both --gpu --check` then matched
every scenario.

### Night forest (issue #475)

`night-forest-1` is the outdoor reference scene of #432, the "before" and "after" of
instancing, level of detail, compression and fog: 2,597,662 triangles, 633,600 of them
grass, under a moon and eleven lanterns, with one animated Knight. The moon and the
lantern beside the Knight cast shadows. `render.shadows.maxLights` is 1 because the Sun
does not count for it (ADR 0067). The scene is a Waica Project,
[`night-forest/`](./night-forest), and the scenario measures that Project's own scene and
registry, whole. With it the sweep had 39 scenarios; `navigation-movers-20` makes 40. To open the forest in a browser:

```sh
pnpm --filter @waica/bench exec vite night-forest
```

It repeats four pieces that `src/forest-art.ts` builds
([`ATTRIBUTION.md`](./night-forest/ATTRIBUTION.md)):

| Piece | Triangles | Times | Drawn by |
|---|---|---|---|
| `old-tree.glb`, built at full detail when the scene loads | 164,960 | 6 | a `Model` for each |
| `tree.glb` | 7,308 | 113 | the copies of one `Model`, `Pines` |
| `rock.glb` | 2,000 | 70 | the copies of one `Model`, `Rocks` |
| `grass.glb`, a patch of 3.2 × 3.2 | 4,800 | 132 | the copies of one `Model`, `Grass` |

`pnpm --filter @waica/bench forest-art` writes these four files, the three of their lighter
versions below and the scene, whose places come from a fixed seed. To swap a piece for a
lighter, compressed or instanced one, change what builds it in `src/forest-art.ts` or how it
is placed in `src/generate-forest.ts`, and run it again. `src/page/night-forest.test.ts`
keeps the total, with every piece whole, within 5% of 2,600,000 and the grass within 5% of
634,000.

Its frames are few, one of warmup and eight measured, because each one is slow without a
GPU: the scenario takes about 40 seconds on the software renderer of the Linux host.
If a run nears the five-minute limit, first shorten the reach of the lantern with a shadow.
A scenario that drew only part of the scene would change its capture too, since
`--capture` opens the same scenario.

Since issue #487 three of the pieces have a lighter version, which the scene draws from some
distance to its camera on (ADR 0082). The generator writes them too:

| Lighter piece | Triangles | From | Drawn, of all |
|---|---|---|---|
| `old-tree-far.glb`: the same branches with fewer sides, and half of the leaves, larger and in one triangle each | 30,592 | 24 | 6 of 6 |
| `tree-far.glb`: the same tiers with the same rims, flat from the trunk to the rim | 906 | 18 | 112 of 113 |
| `grass-far.glb`: the same blades in the same places, in one triangle each | 1,600 | 16 | 116 of 132 |

From its camera, with nothing out of view and without the shadow maps, the scene drew
2,597,662 triangles and now draws 703,230 triangles. `src/page/night-forest.test.ts` counts
them. `src/generate-forest.test.ts` draws the shape of each piece and of its lighter version
from where it takes over, which `LIGHTER` in `src/generate-forest.ts` says, and compares
them. It sees shapes and no light, so capture the scene before and after a change. The pines
and the grass add a few draw calls, since each version of a piece is drawn on its own.

First measurement, at `fe9e69f3`, before any of block C of #432: 927 draw calls and 473
meshes. On the integrated AMD GPU of the Linux host, at 1920×1080, the median frame took
48.3 ms on WebGPU and 55.2 ms on WebGL2, over eight frames and with other work running on
the host. The target of that stage is 16.7 ms.

Since issue #482 the pines, the rocks and the grass are copies (ADR 0078), in the same places
as before and with the same shadows. It went from 927 draw calls to 172, and from 473 meshes
to 53. Measured again side by side, on the same GPU, size and frames, the median went from
47.4 to 49.7 ms on WebGPU and from 53.9 to 51.1 ms on WebGL2: this scene is held back by what
the GPU fills and not by its draw calls, so what is left of the target is for the parts after
this one.

Since issue #487 it has the lighter pieces above: 179 draw calls. Measured side by side, on the
same GPU and size and with other work running on the host, a frame went from 78.3 to 59.6 ms
on WebGPU and from 77.9 to 61.2 ms on WebGL2.

Since issue #490 the leaves of its old trees, the needles of its pines and its grass move with the
wind (ADR 0083), and the bark does not: `WIND` in `src/generate-forest.ts` says how much. The wind
goes by the time of the game, which starts paused here and advances a fixed number of steps, so
every run draws the same instant of it and two captures are still comparable. It is a few
operations more for each vertex of those materials in the picture, and of the leaves and the needles
in the two shadow maps too (the grass casts no shadow), and
no draw call, mesh or material more, since a material that moves takes the place of the file's: the
baseline is the same. Side by side with the commit before, on the integrated AMD GPU at 1920×1080
and with other work running on the host, a frame took the same with the wind as without it: 59.9
against 60.4 ms on WebGPU and 62.8 against 61.9 ms on WebGL2, which is within what two runs differ by.

### Fast shadow filter (issue #501)

The night forest sets `render.shadows.filter` to `fast`: the moon and the lantern's shared
map each take one depth comparison instead of five per receiving pixel. The shadow quality,
map sizes, and limit of one lantern are unchanged.

Measured for the pull request on an integrated AMD GPU (RADV), Chrome 157, at 1920×1080,
with the forest's own page and the filter switched while it runs (`game.shadows.filter`):
the mean of 40 frames paced by `requestAnimationFrame`, two runs each.

| Render Backend | `soft` | `fast` |
|---|---|---|
| WebGPU | 36.6 to 37.0 ms | 31.3 to 31.5 ms |
| WebGL2 | 37.8 to 38.3 ms | 32.1 to 32.3 ms |

Draw calls (360 a frame) and triangles are the same with both, so the baselines do not
change.

### The forest at 0.38.0

Against 0.37.0, side by side in the same run, integrated AMD GPU, Chrome 157, 1920×1080,
mean time between frames, two rounds each, with other work running on the host:

| Render Backend | 0.37.0 | 0.38.0 |
|---|---|---|
| WebGPU | 37.8 ms | 21.9 ms |
| WebGL2 | 39.7 ms | 22.2 ms |

That is about 45 frames per second: the target of 16.7 ms is still not met at that size. The
fast shadow filter and the matte trees and ground are what changed. Each matte mesh has a
material of its own, so the scene counts 52 materials where it counted 25; the draw calls are
the same, and both `night-forest-1` baselines were recorded again on the NVIDIA RTX 5070 Ti.

### Local light range (issue #491, pending the close of this stage of #432)

On the same GPU and at the same resolution, run the following at the base and the new
revision. Compare `night-forest-1` and `indoor-room-1` median and p95 by backend, not the
counter verdict. Do not update a baseline as part of the comparison.

```sh
pnpm bench --backend=both --gpu --check
```

In a separate observation run, inspect `renderObject.pipeline.fragmentProgram.code` in
`renderer.backend.draw`, as the shadow fixture does. Check for `waicaLocalLightRange` in
a lit surface draw in the forest and for its absence in the indoor room. Ignore shadow
map and fullscreen draws. For the two reference scenes the Vite commands are above; for
the timed benchmark the renderer is already captured by `src/draw-counter.ts`.

Measured with the shipped shader in the forest on integrated AMD at 1920×1080, side by side
in the same run: from 60 to 36 ms on WebGPU and from 62 to 38 ms on WebGL2. About 300 of two
million pixels differed by more than 1%. The cutoff itself was not measured.

**Check the cutoff and scaling separately.** In a throwaway third-person Project, use
`localRangeRoom({ post: false, count, overlapping })` and
`writeShadowFixture(project, scene, nativeRange)` from
[`runtime-e2e-shadows-fixtures.mjs`](../../scripts/runtime-e2e-shadows-fixtures.mjs).
Each control is a fresh load; `nativeRange: true` leaves the light list and picture alone
and forces the native shader. The two nearby local lights and the shadowed light are
unchanged as `count` goes from 2 to 30. For this comparison aim the same tight camera at
the central floor so only that fixed region fills the viewport, and use that camera in
every run. Repeat with `overlapping: true`: the extra Spot Lights' ranges overlap that
region but their cones point away. Do not move the nearby lights. Compare GPU-synchronized
median and p95 (see `syncGpu` in `src/draw-counter.ts`) after warmup, both backends. Use a
working marginal-cost criterion of no more than 10% or 0.2 ms (whichever is greater) for
each statistic from 2 to 30; if it fails, revisit grouped light rejection rather than
calling the per-light branch constant-cost.

Repeat the native/automatic pair at 9, 10 and 11 eligible lights. At 10, also measure with
most lamps dark or unlimited (edit the fixture lights' `intensity` or `distance`, not the
reference scenes). Record whether the gain survives the cutoff and whether the normal
path is faster in those edge cases. Shader and pixel checks for the room itself are in the
`shadows` group, with `--webgpu-shadows` required on WebGPU.

Since the close of that stage it has a fog (issue #476), which takes its far trees into the color
the sky has at the horizon, and a sky (issue #481): the stars and the moon that `src/night-sky.ts`
draws from a fixed seed, as a PNG of 8 bits per channel. Measured side by side with the commit
that added the forest (`fe9e69f3`), on the integrated AMD GPU at 1920×1080 and with other work
running on the host, a frame went from 73 to 37 ms on WebGPU and from 73 to 40 ms on WebGL2 with
everything that stage added. Its target of 16.7 ms is not met. The sky is one draw call more, 180,
on both backends: `webgpu--night-forest-1` was recorded then, on the NVIDIA RTX 5070 Ti.

### Recorded WebGL2 run

At `dd8cf9e`, Linux `chichex-linux`, eight CPUs, Chrome 150.0.7871.186,
SwiftShader WebGL2: `--update-baseline` and `--check` both passed at the same SHA.
All 29 scenario counters repeated exactly; all 17 historical baselines remained
identical, including the explicit-Off physics/animation workloads. Qualified
baselines are committed without rewriting historical files.

The same-Game resource exercise passed ten cycles and 121 checkpoints, with zero
outgoing-owner shadow storage. Full recording/check JSON, raw memory values and
timings are in [`.sdd/evidence/issue-203-3d-shadows/bench/`](https://github.com/chichex/waica/tree/6c57a63a5c55ee0f209b86a7ae760246ee3374e6/.sdd/evidence/issue-203-3d-shadows/bench) (removed from the tree; the link is the last commit that has it). Four PointLights and 200
casters measured median 33.2 ms/p95 41.4 ms on this software renderer; timings and
the Off-pair deltas are informational, not portability or frame-rate guarantees.

At the time, `pnpm bench --backend=webgpu --check` failed at the first scenario with
`OperationError: A valid external Instance reference no longer exists.` See the
recorded WebGPU run below for the cause and the fix.

### Recorded WebGPU run (issue #304)

The first-scenario failure was the browser, not the engine. Headless Linux Chrome
starts its GPU process with neither GL nor Vulkan, so no shared image can hold a
WebGPU canvas's swap chain texture: the first frame loses the device, and the same
loss blanked CI's WebGPU frames (issues #151, #262; CI runs no WebGPU since ADR
0054). A WebGPU run on SwiftShader now gives the GPU process Vulkan on SwiftShader
(`--use-angle=swiftshader --enable-features=Vulkan --use-vulkan=swiftshader`;
Chrome ships SwiftShader's Vulkan, and ANGLE on the system's Vulkan would need a
driver a CI runner does not have).
With `--gpu`, NVIDIA's driver cannot present to the headless compositor's Vulkan
surface, so Chrome falls back to software compositing; a first page that asked for a
WebGPU adapter before then got none and fell back to WebGL2. `--gpu` now starts with
`--disable-gpu-compositing`: the bench reads no pixels. The browser e2e shares these
switches (`scripts/runtime-e2e-render-legs.mjs`) but keeps GPU compositing, because
its pixel checks need composited frames; `bench-args.test.ts` keeps the two in step.
ADR 0053 has the details.

At `4b4eb2d8`, on `chichex-linux` (Chrome 157.0.8103.78, `WebGPU: nvidia blackwell`,
an RTX 5070 Ti): `pnpm bench --backend=webgpu --gpu --update-baseline` wrote the 35
`webgpu--*.json` baselines, and `--check` matched every counter in a second run of the
same commit. Every WebGPU counter equals the WebGL2 baseline of the same scenario.
The counters (draw calls, meshes, geometries, materials, textures, entities) count
what the scene asks to draw, so they do not depend on the backend; a difference
between backends would be a finding to explain. The ten-cycle resource exercise
passed on WebGPU too. Timings were taken while other work loaded the host and are
informational.

WebGL2 runtime/editor visual captures are in
[`.sdd/evidence/issue-203-3d-shadows/webgl2/`](https://github.com/chichex/waica/tree/6c57a63a5c55ee0f209b86a7ae760246ee3374e6/.sdd/evidence/issue-203-3d-shadows/webgl2). Positive WebGPU visuals and resource
baselines are not positively verified on this host. On 2026-10-17 the user withdrew
CA-18/21 from this delivery; H-1/H-2 remain optional future verification, not gates.
No tests or backend support were removed. Blank frames, fallback and issue-151
exceptions still do not verify that backend.

The independent browser suite now runs new shadow pixels automatically on
WebGL2. `pnpm test:e2e --webgpu-shadows` explicitly includes their unchanged strict
WebGPU runtime/editor counterparts. Legacy browser checks still run on both
backends by default; pull request CI runs the WebGL2 leg alone (`--backend webgl2`,
ADR 0054). Benchmark flags/baseline gates are unchanged by this CI selection.

After resumption, `--backend=webgl2 --check` passed again at df0b004, including the
ten-cycle resource gate. The exact JSON is `bench/webgl2-resume-check.json` under
the same evidence folder. Unit fixtures now use the runtime temporary directory,
and geometric CPU checks retain every frame/condition while avoiding repeated
matchers and world-matrix traversals. No timeout, tolerance or frame count changed.
