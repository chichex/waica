# A Model draws many copies

Each `Model` was at least one draw call for each of its materials, and only sprites were drawn in batches, so a meadow or a forest of the same pine spent the frame on draw calls (issue #482, first half of item C1 of #432). One `Model` can now draw its glb or its basic shape at thousands of places, in one draw call per material. Placing the copies in the editor is the second half.

**`copies` is a field of `Model`**, and with it empty a `Model` is built as before. A copy has a place, a rotation and a scale in the frame of the entity, and nothing else: no entity, components, name, clips, click or `Collider`. An empty text is the plain `Model`; an empty list, meant for code, is no copy at all, so a game that removes the last one does not see a model appear at the entity.

**The scene file holds a text.** Copies are separated by `;` and each is nine numbers, `x y z`, the rotation in degrees and the scale of each axis, with at most four decimals. The editor saves a scene with `JSON.stringify(…, null, 2)`, which gives a line to each item of a list: 5,000 copies would be 45,000 lines. Code sets a list of objects instead. One function reads both, in the engine and in `validate_project`, with one rule: nine finite numbers and no negative scale. One bad copy leaves none, so the mistake shows, and a NaN never reaches the box around them all.

**One geometry per material.** The meshes of a file that share a material are joined when it arrives, each where its node puts it (`model-parts.ts`), so a file of many meshes costs what its materials do. The copies keep the file's materials. A file with tangents gets materials of its own without them: an instance turns its normals and not its tangents, and three works them out on the screen for any file that has none.

**Each pass leaves out what it does not see, copy by copy.** Before three draws the copies from a camera, the ball around each one is tested against that camera and the ones in view go to the front of the buffer, the nearest first. That order is the one three gives the objects of a scene, and the GPU skips what is already covered: in the order of the file, the night forest took 58 ms a frame on an integrated GPU, against 47 as separate `Model`s, and this way it takes 49. Transparent copies go the farthest first. The test is done in the frame of the entity, so it is exact however the entity is stretched. The buffer goes to the GPU again only when the copies in view are others than in the pass before: for the camera, the last frame; for the shadows, the map drawn before, so several lights write it several times in a frame.

**The shadow maps have a mesh of their own.** A copy out of the frame may cast its shadow into it, so each light needs its own copies. three draws the shadow maps in the middle of the camera's pass. On WebGPU a buffer is written at once and the pass runs whole at its end, so a buffer shared by both would show the camera the copies of a light. Each material has two meshes over one geometry: the camera's, which casts no shadow, and the one of the shadow maps, which is filled for each map and emptied after it, so the camera draws nothing with it. Within a pass it is still one draw call per material.

## Considered options

- **A component of its own beside `Model`.** It would repeat what every reader of a `Model` already does: the shadow fields and their two checks, the box the editor frames, the icons, and the registry of the four archetypes. Rejected.
- **three's `BatchedMesh`**, which culls each copy by itself. It draws through a list of draws, and whether that is one draw call on WebGPU was not checked. Rejected.
- **A list in the scene file**, as `Tilemap.cells` is. The file would be unreadable, as above. Rejected.
- **Bounds for groups of copies instead of each one.** Less work on the CPU for a very large meadow, and one more structure to keep. Left for when a measurement asks for it.

## Accepted risks

- **No mirrored copies.** A negative scale turns the triangles inside out, and three turns them back for an object, not for an instance. What is mirrored is a `Model` of its own.
- **No skeleton.** A skinned file has no copies: `validate_project` reports it, also when the file and the copies come one from a prefab and the other from its instance, and so does a warning at run time.
- **What stands beside the copies knows one model.** An `Animator` plays nothing and warns, and a `Collider` that takes its shape from the file covers one model, at the entity.
- **Lines, points, morph targets and the GPU instances of a file are left out**, with a warning.
- **Copies of a transparent material are sorted among themselves and not with the rest of the scene**, which three sorts by the place of the entity.
- **The culling costs the CPU in proportion to the copies, once per material and pass.** A PointLight with a shadow adds up to six passes.
- **Twice the memory for the places**: 128 bytes a copy for each material, half of them on the GPU for the shadow maps alone. A `Model` with `castShadows: false` does not send that half.

## Consequences

The benchmark's night forest draws its pines, its rocks and its grass as three entities. Unit tests cover the places, the bounds and what each pass leaves out. The `shadows` end-to-end group compares, on WebGL2, copies with the same Models drawn one by one, in a fog and under two lights that cast in the same frame. The WebGPU end-to-end groups and the benchmark run when the stage of #432 closes.
