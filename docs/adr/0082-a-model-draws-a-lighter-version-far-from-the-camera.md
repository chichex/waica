# A Model draws a lighter version far from the camera

A `Model` drew every triangle of its file at any distance, so the night forest of the benchmark spent as much on a tree 40 units away as on one beside the camera, and once its draw calls were few (ADR 0078) that was what kept it from its frame time (issue #487, item C2 of #432). A `Model` can now draw another, lighter file from some distance on, and stop being drawn from another.

**Two fields of `Model`.** `lighter` is a list of `{ src, from }` and `drawDistance` a number, both data of the scene, both in world units. With neither, a `Model` builds and draws what it did. The versions are files that someone made before: the engine makes none, and it ignores the levels a file may bring in `MSFT_lod`, since reading them needs a loader, checks and tests of its own that no scene has asked for.

**One rule picks, for a `Model` and for each copy.** A function with no three in it takes the distance, the limits and the version there is, and gives the version there has to be (`model-versions.ts`). The distance goes from the camera to the origin of the entity, or of the copy, in the world: scaling the entity does not change what a scene wrote. To go back to the version before, the camera has to come 5% nearer than the limit, or a camera that stays there would flicker. The engine remembers the version of each copy by its place in the list. The change is a cut.

**It picks right before drawing, for the camera of the frame.** `Game.drawSurface` does it once the camera is in its place, a shake included, so the editor, whose components do not run, shows the same as the game from its own camera. The shadow maps come after, so the shadow of a model is the one of the version that is seen, wherever the light is, and a model past its `drawDistance` casts none.

**What is not drawn is still the `Model`.** The Pointer, a click in the editor, `handle` and a `Collider` that takes its shape from the file keep to `src`, whatever is drawn and also when nothing is: physics and clicks cannot depend on where the camera is. The lighter files hang in a group that stops any ray.

**An animated `Model` draws no lighter version.** Only its own file is animated: a skeleton, or an `Animator` beside it, keeps it on that file, with a warning at run time and in `validate_project`. Copies are never animated, so an `Animator` changes nothing for them. A file with a clip that nobody plays is like any other. `drawDistance` works for all of them, since hiding a model does not touch its pose.

**Nothing disappears for a file that is missing.** Every version loads with the scene. While one has not arrived, or if it failed or has a skeleton, the one before it is drawn. A field that cannot be read counts as not being there.

## Considered options

- **three's `LOD`.** It picks one object for a whole node, so it does not serve copies that share a mesh, and there would be two rules. Rejected.
- **An `onFrame` hook in `Model`.** It does not run in the editor, and it runs before the camera is where the frame is drawn from. Rejected.
- **`onBeforeRender`**, where copies already leave out what is not seen. three does not call it for a model out of the frame, which may still cast its shadow into it. Rejected.
- **The version for each shadow map by the distance of its light.** A model near a lantern would cast the shadow of a shape that nobody sees. Rejected.
- **A margin in the scene file.** One more number that nobody would set. Rejected.

## Accepted risks

- **A model whose parts are moved by code stands still in its lighter version**: the nodes that move are the ones of its own file.
- **A version whose `from` is past `drawDistance` is never seen**, and nothing reports it: it is one file too many.
- **With copies, each version has room for all of them**, and adds its own draw calls: a few more for far fewer triangles.
- **Taking a copy out of the list may give its version to the one after it**, until the next frame, or for as long as the camera is within the 5%, where both are right.
- **A shadow map that is not drawn again in every frame** (ADR 0067) shows the version before until its turn. A map that keeps what stands still (ADR 0090) is drawn again as a copy chooses another version.
- **The first time a version is seen, its materials are built**, which may take longer than a frame.

## Consequences

The benchmark's night forest draws a lighter old tree, pine and patch of grass, written by the generator of its art, and goes from 2,597,662 triangles to 703,230. Unit tests cover the choice, near and at the limit, with and without copies, and compare the shape of each lighter piece with its own from where it takes over. The `shadows` end-to-end group compares, on WebGL2, a near and a far copy with a `Model` for each. The WebGPU end-to-end groups and the benchmark run when the stage of #432 closes.
