# A 3D scene declares its sky

The background of a 3D scene was a plain color, and an outdoor scene had no sky (issue #481, second half of item A5 of #432; the first is the fog, ADR 0075). `render.lighting.sky` declares one, from an equirectangular image of the project or from the six images of a cube map.

**The sky and the Environment Light are two fields.** Each has its own image, and declaring one does not turn the other on: a scene may want the light of a courtyard under a painted sky, or a sky and no reflections. An image that both name loads once. The rotation of the sky does not turn the light, even with the same image.

**`image` or `faces`, never both.** `{ image, rotation, intensity }` or `{ faces, rotation, intensity }`, where `faces` is a list of six in the order +x, -x, +y, -y, +z, -z. `validate_project` reports a sky with both or with neither; at run time the `image` wins, and a sky with no picture yet, or with a side still missing, asks for nothing and shows the background color. There is no neutral sky, as there is a neutral environment: it would have nothing to show. `rotation` is in degrees around the vertical axis alone, with no limits, so a game can keep adding to it; the height of the moon is the image's. `game.lighting.sky` reads it and changes it live, as it does the fog. It gives the images back as they were written and not as urls, which is what a project's files say and what the game would set again.

**It is `scene.backgroundNode`, and `scene.background` stays the color.** three draws the node first, on a sphere that turns with the camera and never moves with it, behind everything and with no fog, and encodes it as any material: so it works straight on the canvas, in high dynamic range and with an exposure. The color that stays under it is what shows while the images load or when one fails, and what a fog with no color of its own takes. The rotation and the brightness are the scene's own `backgroundRotation` and `backgroundIntensity`, which build no shader again. What a game had put there itself comes back when the sky goes.

**The faces show as three shows them.** A cube map is drawn to be seen from inside and three mirrors its x, so that the usual `px`, `nx`, `py`, `ny`, `pz`, `nz` files show unmirrored and with their edges joined. The +x image is then seen looking toward -x, and the -x one looking toward +x. Undoing it would mirror every cube map made for another engine.

**Six images that are not square, or not of one size, count as an image that failed.** WebGPU takes no such cube map, and the whole frame could be lost with it, so none is built: the background color shows, with one warning.

**The images are counted between the two.** The engine frees the images of a scene with the scene (ADR 0019). With a sky and an Environment Light that may name the same one, `SceneImages` counts who has each and releases it with the last, so that neither takes it from the other. `SceneSurroundings3d` owns both and that count, and `loadScene` keeps what the next scene declares too, so a restart loads nothing and does not blink.

## Considered options

- **`scene.background` with the texture**, which three also draws. The color would be lost for the load, for a failure and for the fog, and three would turn an equirectangular image into a cube map first. Rejected.
- **A large sphere or box of the engine's own.** It would need the depth, the fog, the ambient occlusion and the picking to leave it out one by one, which the background of three already does. Rejected.
- **The sky as part of the Environment Light**, with a switch to show it. It would not allow two images, or a sky with no light. Rejected.

## Accepted risks

- **An equirectangular image shows its pixels**: a 2048 by 1024 one has fewer than 6 pixels for each degree. A cube map or a larger image is sharper.
- **An `.hdr` image is not one**, as for the Environment Light: it is not a format a texture takes.
- **A sky that changes live goes to the background color until all of the new images arrived**, also when only one side of a cube map changes. A game that cannot afford it asks for them first with `game.assets.preload()`.
- **An image that something else shows too** stays in `game.assets` when the sky goes, with the warning of `release()`, as the Environment Light's does.

## Consequences

The snapshot of every 3D scene gains `lighting.sky`, null without one. The third-person end-to-end group checks the pixels on WebGL2 (`scripts/runtime-e2e-third-person-sky.mjs`), and unit tests build the shaders of both kinds for both Render Backends. The WebGPU end-to-end groups and the benchmark run when the stage of #432 closes.
