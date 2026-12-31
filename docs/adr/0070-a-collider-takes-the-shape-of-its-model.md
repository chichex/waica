# A Collider takes the shape of its Model

A `Collider` was a box, a sphere or a capsule with sizes of its own (ADR 0028), so a column, a stair, an arch or a rock of a glb was approximated by hand with boxes. Issue #466 adds three values to `shape`:

- **`cylinder`**, with `radius` and `height`, its total height. It scales as a capsule does.
- **`mesh`**, the triangles of the glb that the `Model` on the same entity draws. It is for the fixed things and the sensors of the level.
- **`hull`**, the convex hull of that glb, for something that moves.

**Where the shape comes from.** From the file the asset cache already holds (`game.assets.modelGeometry(url)`), read once per file: its nodes' transforms are applied, and the entity's scale, as in the drawing. The Collider's `offset` then moves the shape and not the drawing, so without one the two match. It is read from the parsed file and not from the entity's clone, because an `Animator` poses the clone: a skinned model collides in the pose it was built in. A mirrored node or a mirrored entity keeps its triangles facing out.

**When there is a body.** When the file has arrived, and not before.

- With the file in the cache, the body is created as the entity is spawned, as a box's is, so an impulse or a velocity given on that frame is not lost.
- Otherwise the `Model` tells the physics when its file arrives, and the body appears then, without a call from the game and without waiting for any other file.
- **A scene is ready before its first step once `await game.assets.ready()` resolves**, which every template already awaits: it waits for models, and each body is created before it resolves. A scene entered during play has to have its files preloaded: `await game.assets.preload([...])` before `loadScene`. A character simulated earlier falls through the level that is still loading.

**The order of the bodies.** Rapier's results depend on the order its bodies were created in, and files arrive in any order. So a world that got bodies as their files arrived is built once more just before its first step, in the order of the scene's entities. Each body is the one that was first created, whatever a script has done to its entity since, with the velocities, impulses and displacements the game already asked for. After `ready()` or `preload()` a scene simulates the same on every run, whichever came first, a file or Rapier, and the same as when it is loaded again with its files in the cache. A body that waits for its file is created where its entity is when the file arrives; after the first step, that moment changes from run to run, so two such runs may differ.

**What creates no body.** A `mesh` beside a `RigidBody` of any type, no `Model` with a `src` on the entity (a primitive `Model` has sizes: use a box, a sphere or a cylinder), a file that failed, is damaged or has no triangles, and a shape Rapier cannot make, such as a flat hull. Each warns once and the rest of the scene goes on. `validate_project` reports the first two as `invalid-collider-param`, and `inspect_runtime` lists the Collider in `physics.bodies` with the reason in `noBody`, a file still loading included. The warning says what is wrong with the file: a vertex that is not finite, a hull with no volume, points with no convex hull. A damaged file has a triangle that names a vertex it lacks or a number that is not finite; it is caught before Rapier, which would not refuse it but stop working for the whole scene.

**A mesh is a surface, not a solid.** Its inner edges are smoothed (`FIX_INTERNAL_EDGES`), so nothing trips on the joint of two triangles, and Rapier is not told which side is out. From outside, everything reads it as it reads a box: walking, steps, slopes, rays, sweeps, areas that cross it, sensors and the Navigation Grid. A level of a single glb is one collider for its floor and its walls, so the way out of a wall (ADR 0069) keeps the mesh as ground too. How far the body goes to get out is measured in two ways, and the shorter one counts. One is the cast of ADR 0069, which brings the body back onto the solid from outside; near the wall of a mesh it may meet a slope, a step or a curb of the same mesh first, and would send the body too far. The other is how far it has to go to leave the face it is deepest in.

**Known limits**, accepted rather than given a mechanism:

- **A mesh has no inside.** What is all within a closed one touches nothing: a sensor does not hear it, a point or an area does not find it, and a ray from there meets the far side. A body that starts with its centre past a face has no assured way out. For something solid, use a `hull` or one of the simple shapes.
- In an inner corner whose walls are in the same glb, or between a wall and a step of the same glb that are closer than the body is wide, a character that starts inside them may stay where it is. Only a spawn, a teleport or a save does that, and walls in two entities avoid it.
- The Navigation Grid may hold a walkable cell closed within a thick wall. The cells around it are blocked, so no Route reaches it.
- Changing the `src` of a `Model` whose Collider already has its body does not build it again, as changing a `radius` during play does not. The editor's wire does follow it.
- What a glb draws with `EXT_mesh_gpu_instancing` is not part of the shape.
- A character shaped as a cylinder or a hull is not promised to walk as well as a capsule.

Rejected:

- **An oriented mesh** (Rapier's `ORIENTED`), which would give it an inside. It needs a closed glb with every face turned right, which art seldom is, and one that is not gives wrong answers instead of none.
- **One collider per mesh of the glb.** A body with several shapes is the second half of #432's item D1, and every module read one shape per body then. [ADR 0072](./0072-a-collider-has-several-shapes.md) adds them, each with sizes of its own.
- **Creating the bodies in the order of the scene as their files arrive**, each one waiting for those before it. One slow file, or one that never comes, would leave the rest of the level without bodies.
- **Waiting for the files before stepping.** ADR 0019 made readiness a promise beside a scene that already runs, and the host decides what to show meanwhile.
- **A size field that fits the shape to the Model.** The Collider would no longer match what is drawn.
