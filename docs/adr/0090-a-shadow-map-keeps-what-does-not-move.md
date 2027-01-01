# A shadow map keeps what does not move

Every light that cast drew its whole shadow map in every frame, walls and trees included, and drew it again when a game drew the scene a second time, as a mirror does (issue #549, an extra part after #432). In a game with the Sun and two PointLights, five characters fighting took 8.4 ms a frame and 22.8 million triangles; with the maps read and not drawn, 5.6 ms and 7.6 million.

**What stands still is found by the engine.** Once in each frame, when the first map is drawn, it walks what is shown and casts a shadow. An object stands still when nothing of it changed since the walk before: its world matrix, the versions and counts of its attributes and index, its draw range and groups, its instances, every property of its materials, and the version and transform of their textures. So what a game changes directly in three is seen too, at the cost of a walk on the CPU in each frame.

**What stops counts as still after 8 frames without a change.** What moves only in the Simulation Steps is found unchanged in the frames between them, on a screen faster than 60 Hz. Counted as still there, it would join and leave what stands still at every step, and each time the whole face would be drawn. Eight frames cover screens up to 480 Hz. The shadow is right during the wait, since what waits is drawn in every frame.

**A slow `time.scale` outlasts the wait.** The 8 frames are counted in drawn frames and the steps in game time, so a low scale puts more frames between two steps: more than 8 under 0.125 at 60 Hz, or under 0.25 at 120 Hz. Without `interpolate`, what moves only in the steps then counts as still between two of them and joins and leaves what stands still at every step, and each time the face is drawn whole. The shadow stays right and those frames cost what they did without still shadows. At 0 no step runs, so all of that stands still. With `interpolate` it moves in every frame drawn between two steps and counts as moving. This is accepted.

**Some things always count as moving**, whatever the walk finds: a mesh with a skeleton or morph targets, a `BatchedMesh`, a mesh with an `onBeforeShadow` of its own, geometry that a compute shader writes, what is not a mesh (lines, points, sprites), a material with a texture that the GPU draws, and a material with any node. A node may move vertices, as the wind does (ADR 0083). The engine's own copies of a `Model` are the exception to the hook: they say when what they cast changes, which is when a place changes, a copy chooses another version or the file of one arrives.

**A game says that a node material stands still with a mark on it**, `material.userData.waicaStillShadow = true`. It is on the material because that is where the doubt is, it holds for everything that draws with it, and for its matte view. It does not hold for the wind: what the wind moves counts as moving, marked or not. The shadow of a marked material does not follow what its nodes do. The engine marks the ground it paints (`groundMaterials`), whose node only colors it.

**Each face of a map is decided when three draws it** (a flat map has one, a PointLight's has six). By then the matrices are current, the copies have their versions and the shadow camera has its layers. For what that camera sees:

- The same still things, from the same pose, projection and size, and nothing that moves now or did at the last draw: the face is neither drawn nor cleared.
- The same, and something moves: the depth of the still things is copied from a second map into the one that materials read, and what moves is drawn over it. The second map is drawn first when it is out of date.
- The same, and what moved is gone: the copy alone, or the whole face.
- Anything else: the whole face, as before.

The depth is copied bit for bit, so the picture is the same. A PointLight redraws only the faces that see something change.

**A map is drawn at most once in a frame of the engine**, however many cameras draw the scene in it.

**The Sun follows the camera.** Its map keeps what stands still while the camera's framing of it does not change. While the camera moves it, the map is drawn whole, once in each frame. This is accepted.

## Memory

A shadow map gets at most one map more, of its own size, color attachment and depth included, and only once it has at the same time something that stands still and something that moves. It is freed with the map, and made again at another size. With `maxLights` the maps are the shared ones, so their number bounds the second ones too, and what one held is drawn again when it passes to another light. At Medium quality a second map is about 32 MiB for the Sun (2048), 12 MiB for a PointLight (six faces of 512) and 8 MiB for a SpotLight (1024).

## Considered options

- **Deciding in `GameShadows.sync`, with `autoUpdate` off and `needsUpdate` for the maps that need it.** It draws at most once per frame, but it decides before the copies and the shadow cameras are ready. Rejected.
- **Only drawing a map again or not.** `needsUpdate` draws the whole map, which gains nothing for a wall with a character before it. Rejected.
- **Drawing the still depth with a full-screen plane instead of copying it.** It would not keep the bits. Rejected.
- **A list of the nodes that move vertices.** Any node counting is simpler and safer. The price is that a wall with a `colorNode` of the game's is drawn in each frame until it is marked.
- **A property of `Model` for the mark.** It would change the archetypes' pinned lists, and miss materials on meshes that are not a `Model`'s. Rejected.

## Accepted limits and risks

- **A draw that a game makes from `onFrame`**, or from anywhere else outside the engine's own draw, is outside the frame of the engine: every map it reads is drawn whole, and again in the frame. Things can move between that draw and the engine's, and the picture must be the same as before. A reflection drawn inside the frame, as three's `reflector` does, repeats no map.
- **A surface with three's `reflector` that also casts** may lose its own shadow, since three hides it while it draws the reflection, and the map may be drawn then. A reflection camera with other layers has no map of its own.
- **Transmitted shadows** (`renderer.shadowMap.transmitted`), **a `BundleGroup` and an `LOD` that chooses its level itself** make every map be drawn whole in each frame.
- **The planes of a three `ClippingGroup` that move are not seen.** A mesh with an `onBeforeShadow` of its own counts as moving.
- **Lights made directly in three**, without the engine's components, draw as before.
- **A game's `onBeforeRender` or `needsUpdate` on a light's shadow** does not force a map to be drawn again: only a change that the walk reads does.
- **The benchmark's triangle counters may go down** and ask for a new reference.

## Consequences

Unit tests run three's shadow nodes over a renderer that records what each map is asked, for the Sun, PointLights and SpotLights, with and without `maxLights`. The `shadows` end-to-end group checks on WebGL2 that a still caster and a moving one leave their shadows where they are, before and after the still one moves, and that a frame then draws fewer triangles. On WebGL2 the depth is copied by a blit of the engine's own, because three's copy cannot address a face of a cube. On WebGPU it is `copyTextureToTexture`; the WebGPU end-to-end groups and the benchmark run when the stage of #432 closes.
