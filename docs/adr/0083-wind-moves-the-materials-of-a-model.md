# Wind moves the materials of a Model

A game that wanted wind in its trees took the meshes out of `Model` through `THREE` and changed their materials by hand, once the file had arrived and again after every change of scene, and that reached neither the copies (ADR 0078), nor the shadows, nor the editor (issue #490, item C4 of #432). A `Model` can now say that the wind moves it, and a game can give it a material of its own.

**Three fields of `Model` for the wind.** `wind` is how far the top goes to each side, `windSpeed` how many times a second, and `windMaterials` which materials of the file move, by name: the leaves and not the trunk. With `wind` at 0, the default, a `Model` builds and draws what it did, and nothing new is compiled. What cannot be read counts as left out, with a warning, and the engine and `validate_project` read it by one rule (`readModelWind`).

**`wind` is in units of the world, whatever the scale.** So is the direction, one for every `Model`, turned or not. A size that followed the scale of each copy would need that scale in the shader, in a buffer beside the matrices of the copies for the camera and another for the shadow maps.

**The sway goes by the height in the whole `Model`.** The base stands still, the top moves the most, and in between it grows with the square of the height, so a stem bends. The height is measured on the `Model`'s own file, for its lighter versions too, and each mesh counts from where its node stands in it, and one with a skeleton from where its pose puts each vertex. That measure leaves out what a file repeats as GPU instances, and a damaged file has none: those meshes go by their own height.

**Its phase comes from the place in the world**, as a wave some 12 units long that travels over the scene. The copies of a meadow do not go all at once, and a lighter version, a copy and a shadow map each find the same sway at the same place with nothing kept for each copy.

**Its clock is `game.time.now`.** Only the Simulation Steps move it, so a pause stops the wind, two runs show the same one at the same time, and the editor, which runs no step until Play, draws it still.

**One node moves every vertex, in every pass.** What the wind moves is drawn with a clone of the file's material whose `positionNode` is that node, and three carries it into the shadow maps and the ambient occlusion by itself. What differs between two `Model`s is read from the mesh in each draw, so all the materials of a kind share a shader. There is one clone for each material of a file, for the whole game: it is kept beside the material and freed with it, so a restart of the scene finds it there. The material without tangents that copies draw with is kept the same way.

**A material from code is a call, `setMaterial(material, name?)`.** The `Model` keeps it and puts it on whatever it draws from then on. It is drawn as the game made it: the wind does not move it, no clone is made of it, and the game disposes it. A water, a snow or a wet ground is a material that a game writes, and the README has a wet ground; none of them is a field.

**The engine writes a material only where it was asked to.** A `Model` with neither keeps on its meshes whatever is there, also what a game put by hand, and an own material comes back only over one that the engine had put. In the same way, a position node that a game put by hand in the material of a basic shape stays, in place of the wind.

**What the wind moves is what is drawn.** A click and a `Collider` keep to the shape that stands still. The ball that three culls a mesh by grows by the wind, so a top that only the wind takes into view is drawn; the ball of the geometry, which others share, does not.

## Considered options

- **Rebuilding the `Model` with other materials**, as a new `src` does. It leaves a frame with nothing drawn at each change. Rejected.
- **A phase for each copy.** One more buffer for each pass, and the lighter versions and the shadows would have to agree on it. Rejected.
- **Changing the materials of the file in place.** Every other `Model` of the file would move too. Rejected.
- **A clock of its own, by frame.** Smoother on a screen of more than 60 Hz, and it would not stop with the game. Rejected.
- **Correcting the normal map of a game's material on copies**, which are drawn with no tangents. It takes a clone, which would not follow the game's changes. The README says what to do instead.

## Accepted risks

- **A small copy moves as many units as a large one.**
- **The wind advances by steps of 1/60 s**, also on a faster screen and with `interpolate`.
- **Setting `windSpeed` live jumps once** to another point of the sway.
- **The normals stay those of the still shape**, so the light hardly changes with the sway.
- **A shadow map that is not drawn again in every frame** (ADR 0067) shows the sway of its last turn. A map that keeps what stands still (ADR 0090) draws what the wind moves in each frame, unless the game marks its material as still.
- **What a game changes in a file's material after the wind, or the copies of a file with tangents, first drew it** does not reach their clone. It changes the material on the mesh instead, which for those copies is one that every `Model` of the file shares for as long as the file is kept: `setMaterial` changes one `Model` alone.
- **A mesh with a skeleton and the GPU instances of a file are culled by the ball three measures for them**, with no room for the wind, so their edge may go missing at the edge of the picture. Those instances sway by the height in the mesh that they repeat.
- **There is no way back from `setMaterial`** but another material.

## Consequences

The benchmark's night forest moves the leaves of its old trees, the needles of its pines and its grass. Unit tests cover which materials change and come back, the heights, the culling, the clock, and that nothing piles up over several scenes; and they build the shaders of every pass on both backends. The `shadows` end-to-end group checks on WebGL2 that the tops of a `Model` and of two copies, turned and of several sizes, go the same way and as far, that their shadows do too, and that their bases do not. The WebGPU end-to-end groups and the benchmark run when the stage of #432 closes.
