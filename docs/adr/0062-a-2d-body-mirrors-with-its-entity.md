# A 2D body's offset and polygon mirror with its entity

> Extended by [ADR 0063](./0063-an-isometric-parents-mirror-swaps-where-its-children-stand.md): in an isometric scene a mirrored parent's frame swaps where its children stand too, so a child and its body cross to the same side of the screen.
>
> Extended by [ADR 0064](./0064-a-tilemap-ignores-its-entitys-scale-and-rotation-when-drawing-as-well.md): a Tilemap draws on its grid too, whatever its entity's scale and rotation.

ADR 0060 made a flipped 2D parent mirror the frame its children hang in, but a body still read its offset in world units: a `Hitbox`, `Solid` or `DynamicBody` stood at `entity.position.x + offsetX` whatever its entity faced (issue #378). A sword's Hitbox at `offsetX: 0.5` stayed on the right when its character faced left, under a top-down character's flipped sprite, under the platformer motor's negative scale, and on a child that crossed over with its parent. What the entity drew had already turned: an Animated Sprite's offset mirrors with its flip, and anything under a negative x scale draws mirrored. The art and the box disagreed.

**What "mirrored" means.** A 2D entity is mirrored while its world x scale is negative or its Clip Target draws flipped, but not both: exactly when what it draws is mirrored, and when the frame its children hang in is (ADR 0060 negates that frame's x axis for either one, and the two cancel). That covers each way a 2D entity turns: the platformer motor, `Chaser`, `Patrol` and `Projectile` write `scale.x`; a directional clip's `flip` fallback sets the Clip Target's `flipX`; a Child of a flipped Parent has a negated world x scale. `isMirrored(entity)` reads it.

**What mirrors.** While its entity is mirrored, a body mirrors across its entity's origin the way its art does, along the screen's x axis. Without a projection it reads its `offsetX` negated and each polygon point `[x, y]` as `[-x, y]`; `offsetY`, `width`, `height` and `shape` stay, so a rectangle or a circle centered on its entity reads the same either way. The entity's rotation and the size of its scale still change no body. `mirroredLayout(layout, projection)` is that mirror, and `bodyLayout(component)` the layout a body reads now. Every reader goes through one function, `collisionBody(component)`: trigger dispatch, the Spatial Query's `area`, `point` and `ray`, the Solid solver (`resolveSolidAxis`, `moveSolid`, the slope and footing helpers), a `Solid`'s `left`, `right`, `top` and `bottom` (and the Navigation Grid that reads them), `DynamicBody`, a 2D `Chaser`'s body (its Hitbox's) and `MeleeAttack`'s 2D swing (anchored on its Hitbox). An author writes a body's offset on the side the entity's unmirrored art faces, the convention of a child's local position (ADR 0060):

```json
{ "name": "Hero", "prefab": "characters/player", "position": [4, 2] },
{ "name": "Sword", "parent": "Hero", "position": [0.5, 0.2], "components": [
  { "type": "Sprite", "props": { "texture": "src/art/sword.png" } },
  { "type": "Hitbox", "props": { "layer": "sword", "collidesWith": ["enemy"], "width": 0.4, "height": 0.2, "offsetX": 0.3 } }
] }
```

Facing east the box is centered at the hero's `x + 0.8`; facing west, at `x - 0.8`. A prop placed mirrored collides the way it is drawn: `{ "name": "Ramp-2", "prefab": "tiles/ramp", "position": [20, -2], "scale": [-1, 1, 1] }` rises to the left, its Solid included.

**An isometric scene.** There the screen's x axis is not a logical one: `projectIsometric(lx, ly)` draws at `(lx - ly, -(lx + ly) / 2)`, so a mirror along the screen's x swaps the two logical axes. A body's offsets swap, its `width` and `height` swap, and it reads each polygon point `[x, y]` as `[y, x]`. A Hitbox at `offsetX: 0.5, offsetY: -0.5` stands one unit east of its character on screen; turned, it reads at `(-0.5, 0.5)`, one unit west. A centered body reads the same either way only when it is as wide as it is high.

**A Tilemap's Solids** stay out of the mirror. They stand on its grid, in the cells `cellAt` and `cellBounds` name, and those do not mirror, so a Tilemap placed with a negative x scale collides and answers cell queries as it did before this decision (ADR 0064 draws it there too).

**A body a mirror leaves as it is never reads its entity's mirror**: a rectangle or circle centered on its entity (isometric: on its diagonal, and square), and a Tilemap's Solids. The Solid solver reads every Solid's body at each sample, so those pay for no mirror.

**A turn is not a move.** A body crosses its entity's origin in the instant its entity turns. A Hitbox's overlaps follow from the next dispatch. A root Solid's box is moved through nothing: what stood on it is not carried, and a body it now overlaps is inside it and falls out (ADR 0036's rule for a move that starts inside a Solid). A Solid Child is the exception, since the engine places it through `moveSolid` (ADR 0050): it moves the box by the child's move plus the turn of its offset, so a box that crosses to the other side of its parent carries what stands on it and pushes what is in its way the whole way; a polygon's shape, and an isometric box's size, mirror where it lands. A `DynamicBody` turned into a Solid comes out of it on its next update, through the recovery a body spawned inside one gets. A 2D Chaser that turns an off-center Hitbox into a wall can move through that wall, as any move that starts inside a Solid can. The motors' own boxes (`PlatformerMotor`'s `hitboxWidth` by `hitboxHeight`, the grid motors') are centered on their entity, so turning never moves them.

**The editor** draws and edits a collision box where the engine reads it: on an entity placed mirrored, its outline and handles are drawn mirrored through the scene's projection, and a drag writes back the authored offsets, size and points, which the inspector shows.

**The stock archetypes.** One stock body changes: the isometric orc's Hitbox, 0.8 by 0.7 and centered, reads 0.7 by 0.8 while its art draws flipped (walking back along its rail, toward the screen's north-west), the way that art covers the ground. Every other body a stock entity can turn with reads the same mirrored, and the platformer demo's one entity placed mirrored, its Turret, has a centered Solid. The platformer ramp's polygon is not symmetric, but the ramp is a tile that never turns, and no stock scene places it mirrored or under a parent. The isometric villager's, tree's and rock's Solids are not square, but nothing turns them: the villager has no motor, `Patrol` or `Chaser` to give it a facing, and the tree and rock are sprites no scene places mirrored. `stock-body-mirror.test.ts` pins all of it; no stock scene or prefab changes.

## Considered options

- **The sprite's flip alone** (the Clip Target's `flipX`). Rejected: the platformer motor, `Chaser`, `Patrol` and `Projectile` turn by their scale, and a child that crosses with its parent turns by its world scale.
- **The x scale alone** (`scale.x < 0`). Rejected: a top-down or isometric character turns by its Clip Target's flip and never writes its scale (ADR 0060), so its box would stay where it was.
- **Mirroring Hitboxes only**, leaving Solids and DynamicBodies in world units, for a moving platform that turns. Rejected: a Solid on a prop placed mirrored, the ramp above, would block where nothing is drawn; nothing stock turns a Solid at run time (a `MovingPlatform` never turns, the Turret is placed mirrored and stays so); and a Solid Child crosses through `moveSolid` instead of jumping. One rule for every body is one rule to learn.
- **Negating the x offset in every projection.** Rejected: in an isometric scene it moves a box to the wrong screen side. The Hitbox above, one unit east, would read at `(-0.5, -0.5)`: above its character on screen, not west of it.
- **Mirroring a Tilemap's Solids with it**, and its cell queries with them. Rejected: a Tilemap is a grid, and its Solids and `cellAt` must name the same cell; mirroring the cell queries would change every reader of them for a placement no stock Tilemap uses.
- **The whole frame**: a body scaled by the size of its entity's scale and turned with its rotation, as a 3D `Collider`'s `offset` is. Rejected here: a 2D body's size has always been in world units, and every scaled prop would collide differently. Left out.
- **A per-body opt-out** (`"mirror": false`). Left out, as ADR 0060 left out a per-child one: nothing asks for it.
- **A vertical mirror** under a negative y scale. Left out: no archetype turns upside down, and a Clip Target has no vertical flip.

## Consequences

`@waica/engine` exports `isMirrored(entity)`, `collisionBody(component)` (with its parameter type, `BodyComponent`), `bodyLayout(component)` and `mirroredLayout(layout, projection)` (with `BodyLayout`); `collisionBody` is how a script reads where a body stands. A body with an `offsetX`, or a polygon that is not symmetric across its entity, on an entity that turns or is placed mirrored, collides on the other side while mirrored; one on an entity that is never mirrored collides as before. The Runtime Snapshot and the inspector still show the authored props. `Checkpoint.spawnOffset` in 2D is not a body and stays in world units.

Left out: the whole frame (scale and rotation), an opt-out, a vertical mirror, a turn that a mover resolves against the Solids it turns into (a 2D Chaser moves through them), and the editor's appearance boxes, which still ignore the entity's scale. Two gaps left before this decision are closed since: ADR 0060's child frame in an isometric scene, which negated the logical x axis, swaps the logical axes (ADR 0063), and a Tilemap placed mirrored, which drew mirrored but collided and answered cell queries on its unmirrored grid, draws on that grid (ADR 0064).
