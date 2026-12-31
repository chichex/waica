# A Collider has several shapes

An entity had one `Collider` and one shape (ADR 0028), so a table took one entity per piece, and as a moving body it could not be done at all. Issue #472, the second half of item D1 of #432, lets one entity have several shapes that act as one body.

**The extra shapes are data of the `Collider`.** Its own shape stays in `shape`, `size`, `radius`, `height` and `offset`, written as before. `shapes`, empty by default, lists the others:

```json
{ "type": "Collider", "props": {
  "size": [2, 0.2, 2], "offset": [0, 1, 0],
  "shapes": [
    { "size": [0.2, 0.9, 0.2], "offset": [-0.9, 0.45, -0.9] },
    { "shape": "cylinder", "radius": 0.1, "height": 0.9, "offset": [0.9, 0.45, 0.9], "rotation": [0, 0, 5] }
  ]
} }
```

- Each is a box, a sphere, a capsule or a cylinder with its sizes, its `offset` and its `rotation`, Euler angles in degrees as an entity's. A field it leaves out is a new Collider's.
- A `mesh` and a `hull` are only for the Collider's own shape: they come from the one `Model` of the entity, load with its file and have no sizes. A `hull` may have extra shapes, and the whole body appears when its file arrives (ADR 0070).
- They share `sensor`, `layer`, `collidesWith`, `friction` and `restitution` with their Collider.
- The Collider's own shape has no `rotation`. A piece that is turned goes in the list.

**One bad shape leaves the entity with no body**, with one warning that names it by its place in the list, from 0: `shapes[1]: a box needs a size of three positive numbers`. A table that lacks a leg and falls over would not say why. `validate_project` reports it as `invalid-collider-param` at `Collider.shapes[1].size`.

**The mass is still the `RigidBody`'s**, split among the shapes by their volume, so the centre of mass and the inertia are those of a thing of one material. With one shape the numbers are the ones of before.

**One body, one entity, to everyone else.** `onCollide` and `onBodyContact` tell about another entity once per step while they touch, however many shapes of the two do, as they did with one shape. A ray and a cast meet the entity once, at the nearest of its shapes, and an area or a point has it once. A walker stands on, is stopped by and gets out of each shape as if it were an entity. The Runtime Snapshot adds to such a body `shapes`, the names of the extra ones. The Navigation Grid reads every shape of the fixed level, and a `Door` is reached from around them all.

**A kinematic body walks with its Collider's own shape alone.** That shape stops at walls, climbs steps, stands on the ground and gets out of a wall (ADR 0069), exactly as in a body without extra shapes, and the Navigation Grid measures the walker by it. The extra ones go with the body, solid or sensor to everything else, and never stop its walk: they pass through walls and sink into the floor. Rapier's character controller moves one collider. Moving each shape by what the one before it allowed was planned first, and dropped for this: every step would cost one more sweep per shape, and the ground, the snap and the way out of a wall would each need a rule to choose among them.

**The scale of the entity** multiplies an extra shape's `offset` along the entity's axes, and its sizes along its own, by the rules of the Collider's own. A turned shape is never sheared, which Rapier could not simulate. The editor draws an extra shape as the engine builds it.

`ParamSpec.kind` gains `list`: a list of objects, whose fields `item` describes with a `ParamSpec` each. The inspector draws them with the rows it has for those kinds. `colliderShapes(collider)` gives the shapes at the scale of their entity, the extra ones already checked, to the engine that builds them, the `Door` that is reached around them and the editor that draws the extra ones.

The rule of the scale is in `sizesAt`, behind that function, and two copies of it stay for the Collider's own shape, which change with it: `sizedExtent` in `navigation-grid-3d.ts`, which measures a walker, and `roundingOf` in `viewport-3d-helpers.ts`, which keeps the wire of a cylinder round.

**Known limits**, accepted rather than given a mechanism:

- The extra shapes of a walker do not stop its walk or count for its Route, as above.
- A kinematic body does not turn its shapes as its entity turns, as before. It shows more with shapes that are not the same from every side.
- Where two shapes overlap, that part counts twice in the split of the mass. The total does not change; the centre of mass moves a little toward it.
- With an uneven scale, a turned shape differs from the drawing of the model, which is sheared. With a negative one, its turn is not mirrored.
- The feet of an entity that does not walk, as the goal of a `Chaser`, are those of the Collider's own shape too. For a table, make a leg its own shape if a low ceiling is over it.
- Changing `shapes` during play does not build the body again, as changing a `radius` does not.

Rejected:

- **Several `Collider` components on one entity.** An entity has one component of each kind, and each would bring its own `layer`, `sensor` and `friction`.
- **All the shapes in the list, its own included.** Every scene would have to be written again, or be read in two ways.
- **Leaving out the bad shape and building the rest.** See above.
- **An equal share of the mass for each shape.** Four thin legs would weigh four times their top.
- **Decomposing the mesh of a `Model` into convex pieces.** It is out of the scope of #472.
