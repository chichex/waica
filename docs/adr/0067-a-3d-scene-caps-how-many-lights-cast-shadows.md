# A 3D scene caps how many lights cast shadows, and they take turns on shared maps

Every 3D light that cast a shadow paid for it, near or far, and nothing limited how many did (issue #458, item C3 of #432). Most of that cost is reading the shadow maps for each pixel, not drawing them. `render.shadows.maxLights` says how many PointLights and SpotLights cast at once, from 0 to 4. The rest still light the scene. Without the field there is no limit, as before. The Sun always casts and never counts: losing its shadow changes the whole scene.

**The lights a player notices most have the turns.** A light is worth `intensity × r² / (r² + d²)`, where `r` is how far its shadow reaches and `d` its distance to the point the camera looks at: what an Orbit Camera follows, or the point on the camera's axis as far as its declared target. In third person the lights near the character win, not those next to the camera. A light whose reach does not touch the view takes no turn, and neither does one that is hidden, gives no light or has `castShadows` off. Between equals, the scene's order decides.

**Holding a turn is worth 25 %.** Another light has to matter 1.25 times more to take it, and the light that has it only loses it out of view when its reach, made 1.25 times larger, no longer touches the view. A camera that stands on either border changes nothing.

**A turn passes through a fade.** The shadow that leaves fades out over 12 Simulation Steps, and only then does the next one fade in over another 12: 0.2 s each. For a moment there is one shadow fewer, and never one more. A scene that loads, a Save that is put back or a limit that is set live shows its shadows whole at once.

**It is chosen after each Simulation Step**, from the scene camera where the step left it. A drawn frame has a shaken camera and there may be any number of them, so choosing there would make the shadows depend on the frame rate. The same steps give the same shadows. A paused game holds its fades still.

**The lights share a fixed set of maps, so a turn builds no shader.** three writes into each material's shader which lights cast, so turning `castShadow` on and off would compile again at every turn. Instead the scene has `maxLights` shadow maps per kind of light, each drawn from a light that is never in the scene. Every light that casts reads all the maps of its kind and takes of each as much as a uniform says: 1 of the map it owns, a part while it fades, 0 of the others. When a turn passes, the map moves to the new light and the uniforms change. In the shader the darkness of each map is one variable, so a pixel reads a map once, for two lights or for twelve. A map that nobody owns is not drawn, and a condition around it skips its reads. A map that has an owner draws again only what moved (ADR 0090).

There is one set per kind because a PointLight's map is a cube and a SpotLight's is not. The two sets never have more than `maxLights` maps in use between them.

**The editor's viewport shows every shadow.** In edit mode it draws through a camera of its own (ADR 0030), and shadows that came and went as the author looks around would say nothing about the game. The limit is off while `cameraRig.viewCamera` is set. Play draws through the scene camera and follows the limit.

`inspect_runtime` keeps `shadows.enabled` for a light that may cast, and adds `shadows.casting` for one that does now. A light that fades out is still casting.

## Measured cost

WebGPU at 1920×1080 on an integrated AMD GPU, median milliseconds per frame. Other processes were running: with the machine idle, the room takes 24.9 ms without a limit.

| | No limit | `maxLights: 2` | `maxLights: 1` |
|---|---|---|---|
| The benchmark's indoor room (four PointLights) | 31.35 (658 draw calls) | 17.05 (406 draw calls) | not measured |
| The third-person demo, first run | 19.20 | 15.10 | 13.30 |
| The third-person demo, second run | 19.20 | 15.20 | 13.40 |

- **A turn that passes** drew its longest frame in 18.30 ms in the room, against 166.70 ms for a frame that builds the shaders. three held 15 shader programs before and after it. That number alone would not show a program that is freed and built again, so `--shadow-lights` now counts the ones built during the turn, and unit tests check that the shader and its key stay the same.
- **Setting, changing or clearing the limit live** builds once more the shaders of every material the lights reach. That frame took 166.70 ms in the room. A game that offers the limit as a setting pays it when the player changes it.

The demo and new third-person projects use 2. It is under the 16.7 ms of 60 frames per second, and the courtyard looks almost the same as with every shadow.

## Considered options

- **Turning `castShadow` on and off per light.** It is the simplest, and it compiles shaders at every turn. Rejected.
- **Each light keeps its own map, and a uniform closes the ones without a turn.** No turn compiles, but each light still takes a texture of the material. Twelve torches take 12 of the 16 that WebGL2 gives it, with a limit of 2 as well, and leave a textured material short. Rejected.
- **Drawing the light that wins with one of a fixed set of three lights that cast.** The same idea with more to copy: the light's color, reach and cone, its own light turned off, and all of it put back. Sharing only the shadow gives the same picture. Rejected.

## Accepted risks

- **Textures.** With `maxLights: 4` and lights of both kinds there are 4 cube maps, 4 plane maps and the Sun's: 9 of the 16 textures WebGL2 gives a material. It leaves 7 for the material, the environment and the ambient occlusion, and one that needs more does not fit. That is why the field stops at 4.
- **Walls do not count.** A light behind a wall, whose reach touches the view, can take a turn.
- **Lights with a `shadowMapSize` of their own.** A turn between two sizes allocates the map again. It compiles nothing.
- **A light with a very wide cone** (`angle` near 89) counts as reaching almost everything.

## Consequences

The center and the radius of a PointLight's shadow are now uniforms of the render, not of each object. three does not write an object's uniforms again while the object stands still, so a wall could keep the old place of a light that had moved. The shared maps move at every turn and needed it, and scenes without a limit get the correction too.

Unit tests build the shaders for both Render Backends and count their reads. The `shadows` end-to-end group checks the pixels on WebGL2, with the limit in the scene and set live. The WebGPU end-to-end groups and the WebGPU benchmark run when the stage of #432 closes. `pnpm bench --shadow-lights=<n>` repeats the measurement of the room, and [the benchmark's README](../../packages/bench/README.md#limit-the-lights-with-shadows-issue-458) says how to repeat the demo's.
