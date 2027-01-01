# A reflection is drawn before the picture, filtered by object

Status: accepted. Issue #553.

three's `reflector()` in a node material draws the whole scene a second time from under the surface. To leave things out, a game had to reach its virtual camera and use layers, put the lights in them too, and the layers of `game.camera` changed with it.

The engine gives `createReflection3d(game, surface, entities?)`: a texture node for a material of the game's, and `add` and `remove` for what shows in it. It keeps three's `reflector()` for the mirrored camera and its target, through `target`, `getVirtualCamera`, `getRenderTarget` and `updateBefore`, and puts it in no material.

## The order of the draw

The reflection is a pass of its own, after the fog of the frame is set and before the ambient occlusion and the picture, and the material of the game only reads a texture. A `reflector()` in a material draws in the middle of the picture, and on WebGPU what it writes in the buffers of copies and particles then changes what the picture had already queued (`model-copies-mesh.ts` has the same problem with shadows). Drawn one after the other, both write the same buffers in turn, so copies need no buffer of their own for the reflection, and particles are turned to the mirrored camera and back.

Reflections are kept with the `SceneDrain`s, which `game.ts` already asks on each Simulation Step and empties with the scene. `dispose()` takes one out before that.

A scene compiled before it is shown (ADR 0089) does each reflection last, once its shadow maps are drawn: the render of the mirrored camera is recorded and compiled in one browser task and drawn for real in another, with no map drawn again. `compileAsync` takes no render object function, so for that call what the filter leaves out is in no layer, which three's projection tests; lights are never masked, or the shaders would be others. A reflection whose surface is out of view then compiles as it is first drawn.

The shadow maps are drawn once in the frame, by the first render that reads them, which is now the reflection, with every caster (ADR 0090).

## The filter is by object

The reflection sets a render object function, as the still shadows and the ambient occlusion do, and draws an object only when it draws for a chosen entity or for one that hangs from it. Reserved layers, the other way, would take layers from the game, would need every mesh that arrives late to be marked, and would change the still shadows, which read the layers. The price is that three still walks and culls all that the mirrored camera sees.

Only what the mirrored camera draws is filtered: a render nested in it, as `PMREMGenerator`'s, draws as it would anywhere.

## Consequences

- The plane goes through the origin of the surface entity and faces its +Y. One reflection has one surface; surfaces at one height can be the copies of one `Model`.
- The texture holds linear colors, so the background color is given to that draw in linear values.
- The target asks for a stencil it does not use: three shares what it builds among targets with the same attachments, and an HDR frame with no MSAA would then build every material twice a frame under ambient occlusion.

## Accepted limits

- What is reflected has no ambient occlusion: the one there is belongs to the camera of the picture.
- With a choice, what a game added to `game.scene` with no entity is not reflected, nor are the particles left by a destroyed entity. With no choice those particles show facing the game's camera.
- The surface of another reflection that shows in this one has its last drawing.
- A `shadowNode` of the game's own is drawn twice in a frame with a reflection.
- A surface made of copies is taken as one box around all of them.
