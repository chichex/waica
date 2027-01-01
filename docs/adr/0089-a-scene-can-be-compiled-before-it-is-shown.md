# A scene can be compiled before it is shown

The shaders of a 3D scene are compiled by the first frame that draws it, and the page waits for the driver: 1.8 to 6.5 s in a game on 0.38.0, going from an interior to a night exterior, with the fade and the loading animation frozen (issue #550). ADR 0080 keeps the programs of the scene that is replaced, and does nothing for a scene never drawn. Now `game.loadSceneCompiled(name)` changes the scene as `loadSceneByName` does and holds it until it is compiled. A game that does not call it changes scenes as before.

**The change is the one of today, and the new scene waits.** The old scene goes, the new one loads and its components start, and `'sceneLoaded'` is emitted. Then the scene is neither drawn nor simulated until `game.ready()` and `game.assets.ready()` resolved and its frame was compiled. The player is behind a fade, so the scene that left does not have to stay on screen, and no second Game and no hidden copy of a scene is needed.

**The fade moves without a Simulation Step.** This is an exception to ADR 0020, where Camera Effects advance only inside a step. A waiting scene runs no step, but the loop goes on reading the devices, advancing the Camera Effects and closing the input frame, or the fade that covers the change would freeze. The UI and the audio go on too.

**The frame is recorded, not listed.** `draw()` runs once with the renderer's `render` and `clear` replaced, so each render is noted with its target and `contextNode` and none reaches the canvas. Whatever pass `draw()` has today or gains later is compiled without being named twice. Each pass then goes to three's `compileAsync`, one per browser task, in the queue of `assets.prepare()`, with the culling off so that what the camera does not see is compiled too.

**What three cannot compile ahead is drawn aside.** `compileAsync` draws no shadow map, ignores the function the ambient occlusion draws its surfaces with, and leaves out what a node draws of its own. The occlusion is drawn into its own targets before the scene is compiled. The bloom draws its seven passes from a node of the quad that reads them, so each quad that goes to the canvas is drawn once into a target in its place. Each shadow map is then drawn alone, with the others off for that draw. What goes to the canvas is drawn for this into a target of its own, freed afterwards, so the canvas keeps its last picture. The culling is off for these draws too. They run outside an engine frame, so the still shadows of ADR 0090 draw each map whole and keep nothing of it: the first visible frame draws it whole again.

**What reads the shadow maps goes last.** A reflection draws from another camera with the lights of the picture, so drawn first it drew every shadow map and linked every program in one task (issue #555). Once the maps are drawn, each reflection in view has what its mirrored camera draws compiled in one task and is drawn in the next, with every map left as it is (ADR 0091).

**The physics world is ordered during the wait.** What ADR 0070 does before the first step builds every trimesh a second time, about 0.17 s in a scene with a large level. The wait does it once `game.assets.ready()` resolved, in a task of its own and before the frame is recorded. A body that arrives later still makes the next step order the world.

**No input of the wait reaches the scene.** The wait ends a browser task after its last block, for the browser to deliver what it still holds, and then takes what a step would take and drops it: the click, the keys, the mouse buttons, the wheel, the gamepad and the drag of a finger. What is still held counts as held and not as just pressed, and a finger put down during the wait gives no click as it lifts.

**The wait always ends.** A failed `ready()`, a throw while the frame is prepared, a failed compile or a failed draw warns once and shows the scene as today. Another change of scene, `unloadScene()` and `dispose()` end it with false.

## Considered options

- **A second, hidden Game that prepares a scene while another is shown** (issue #548). It loads a scene twice and starts its components twice, and buys nothing behind a fade. Rejected.
- **Compiling every change of scene.** It would change when a scene first draws for every game, and the pinned digests. Rejected.
- **Using the pause (`simulate = false`) as the wait.** It stops the audio and the fade, goes on drawing and runs `onUpdate`. Rejected.

## Accepted risks

- **Some blocks remain:** building the physics world again, preparing the recorded frame, the first draw of a shadow map, of the occlusion and of a reflection, and the first visible frame. Each shadow map draws the whole scene again, so the wait grows with their number.
- **The browser does not promise that one task delivers all the input it holds.** What comes later counts for the new scene.
- **What is hidden, or added after the frame is recorded, compiles when it is first drawn.**
- **A Shake or Flash that the new scene starts spends its time during the wait.**
- **Resizing the canvas during the wait** may leave it empty until the scene shows.
- **There is no time limit.** A failed file does not hold the wait; one that never answers does.
- **A pass under way when another scene wins is finished by three.** Its error is ignored, and the next compile waits for it.
- **In a Run Session a `step` during the wait counts as a frame,** and how many pass depends on the machine. Only a game that calls the new method is affected.
- **A restart still links three lit shaders of the scene again,** as it does after `loadSceneByName`: each is an earlier one with members of its uniform blocks, `cameraWorldMatrix` among them, in another order.

## Consequences

Only a browser shows that a program was compiled. The `third-person-respawn` end-to-end group checks it on WebGL2 (`scripts/runtime-e2e-third-person-compile.mjs`): the first frames of a compiled scene create no program, those of the same scene loaded with `loadSceneByName` do, a restart after the first creates no more than after the second, and it reports the longest block. The WebGPU end-to-end groups and the benchmark run when the stage closes.
