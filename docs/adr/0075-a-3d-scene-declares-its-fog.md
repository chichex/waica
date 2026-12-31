# A 3D scene declares its fog

In a 3D scene what is far ended sharply against a plain color, and a game could only add a fog by hand through `THREE` (issue #476, first half of item A5 of #432). `render.lighting.fog` declares one, linear or exponential.

**It lives beside the scene's other light.** `render.lighting.fog` is `{ kind, color, near, far }` for a `linear` fog, the default, and `{ kind: 'exponential', color, density }` for the other. `{}` is enough to see one: linear, from 20 units to 100; an exponential one has a density of 0.02. `game.lighting.fog` reads it and changes it live, field by field, takes it away with null and puts one in any 3D scene, also one that declares none. A change of kind starts from the default numbers of the new one and keeps the color. A 2D scene has no fog, and one declared there is reported and ignored.

**Without a color it has the background's**, so the horizon shows no line. The color is taken from the three scene and not from the `background` option of the `Game`: that is what is on the screen, in the editor's viewport too, whose background is another one. `scene.background` holds the color as the canvas stores it (ADR 0025) and a material mixes the fog in linear light, so the color is converted on the way.

**The materials draw it.** It is three's own fog, `rangeFogFactor` or `densityFogFactor`, the curve of `FogExp2`. It covers the light a surface already has, the ambient occlusion included, so the shade of a corner fades with it. It comes before the frame is encoded, so it is the same straight on the canvas, in high dynamic range and with a bloom.

**It is `scene.fogNode`, never `scene.fog`.** `scene.fog` has one color for every material, and it is where a game that adds a fog by hand puts it. three reads `fogNode` first, so a declared fog wins, and a scene that declares none draws the game's own as before.

**Added light fades to black.** Something drawn with additive blending, a flame or a spark, would get brighter with the distance if it faded into the fog's color. Its fog is black, which adds nothing. It is decided for each object as it is drawn, by the blending of its material, so it holds for whatever a game draws that way and for a blend that changes live. The particles mark their material to be built again when their blend changes (`needsUpdate`); a game that changes the `blending` of a material of its own does it itself, as three asks for any such change. The color, the distances and the density are one value per render, as in three's own fog: three does not write again the values of an object that stands still, so a change would not reach them there.

**The editor's overlays stay out of it.** The grid, the wires, the icons and the selection set `fog: false`, so what is far can still be edited.

## Considered options

- **`THREE.Fog` and `THREE.FogExp2`.** One color for every material, and they would overwrite a fog that a game put by hand. Rejected.
- **A black fog set on the material of the particles.** It would leave out what a game draws additively by itself, and it would have to follow each change of blend. Rejected.

## Accepted risks

- **Going on or off and another kind compile the scene's materials again**, which can take longer than a frame. The distances, the density and the color do not.
- **A linear fog starts and is full at the distances given, but eases in between**: three uses a smooth step and not a straight line.
- **The distance is measured along the camera's view**, not to its point, so something at the edge of the screen looks a little clearer than something as far away in its centre.
- **A `far` that is not beyond `near` is drawn as a fog that is full at once.** `validate_project` reports it, with the defaults of what the scene leaves out counted.
- **A background that is not a color**, a texture a game puts on `scene.background` itself, leaves a fog with no color of its own with the last background color the scene had, also when it starts later, and never with white or with the color of the fog before it (issue #481). A declared sky is not one: it leaves the background color where it is (ADR 0077).
- **A material with multiplicative or subtractive blending** takes the fog's color like any other.

## Consequences

The snapshot of every 3D scene gains `lighting.fog`, null without one. The third-person end-to-end group checks the pixels on WebGL2 (`scripts/runtime-e2e-third-person-fog.mjs`), and unit tests build the shaders of both kinds for both Render Backends. The WebGPU end-to-end groups and the benchmark run when the stage of #432 closes.
