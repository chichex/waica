# An isometric parent's mirror swaps where its children stand

ADR 0060 mirrors the frame a 2D child hangs in while its parent is mirrored (its world x scale negative or its Clip Target drawn flipped, not both, ADR 0062) by negating the frame's x axis: the logical x axis. In an isometric scene that is the wrong mirror for where the child stands (issue #385). `projectIsometric(lx, ly)` draws at `(lx - ly, -(lx + ly) / 2)`, so the screen's mirror swaps the two logical axes, `(lx, ly) -> (ly, lx)`, as ADR 0062 already mirrors a body's offsets there. A sword child at local `(0.5, -0.5)` draws one unit east of its character; turned west, it landed at logical `(-0.5, -0.5)`, half a unit above its character on screen (y is up), instead of at `(-0.5, 0.5)`, one unit west.

**Where it stands swaps; how it turns and draws does not.** In an isometric scene a mirrored frame reads its child's local position with its logical axes swapped: the child stands at its parent's position plus the swap of its local position, through the parent's rotation and scale as before. With `T`, `R` and `S` the parent's position, rotation and scale, the child's position goes through `T·R·S·W`, the swap `W` applied first, where a flat scene's goes through `T·R·S·M`, the x mirror `M` first. Its rotation and scale keep the x mirror they had: three applies them on screen, where negating x is the screen's mirror, so its art draws flipped (its world x scale negative) and a blade raised 30° toward its parent's front stays raised toward the new front. Both directions go through one pair of functions, `childWorldMatrix(frame, local, out)` and `childLocalMatrix(frame, world, out)`, over a `ChildFrame` (the parent's frame matrix and whether it swaps, `swapsChildAxes(mirrored, projection)`), so placing a child from its local pose and reading its local pose back from where it stands agree:

- **A script's write** to a child's world position is read in the frame of its last placement (ADR 0050), swapped when that frame is: a sword written at logical offset `(-1, 0)` from a turned character, one unit west of it on screen and half a unit up, reads as local `(0, -1)` and stands at that offset, one unit east and half a unit up, when the character turns back. A write in the step the parent turns is read in the frame from before the turn and crosses over with it, as in a flat scene.
- **An `attach` that keeps the entity where it stands** reads its local position swapped under a mirrored parent.
- **Nested children.** A child of a mirrored parent is mirrored itself (its world x scale is negative), so its own children stand swapped across it, and a whole arm draws mirrored on screen.
- **The child's bodies.** A child of a mirrored parent is mirrored, so its Hitbox, Solid and DynamicBody read their offsets swapped (ADR 0062): a sword's box turns to the side of the screen the sword crossed to. A Solid child crosses through `moveSolid` (ADR 0062), now to the swapped place.
- **The editor.** Reparenting an entity where it stands, in the outliner or the inspector, reads its position through the same functions, so in an isometric scene under a parent placed with a negative x scale it writes the swapped local position the engine places it at. The editor holds a root's scale as declared and a child's as its world matrix decomposes, as the engine does, so it tells a mirrored parent the way the engine does. A Clip Target's flip is never declared in a scene, so it does not enter there.

A swap composed into the frame's matrix would decompose as a quarter turn of the child's rotation, so the position takes its own path. The frame's matrix stays the mirrored one of ADR 0060, and the child's position is turned a quarter, `(x, y) -> (-y, x)`, before it applies: the frame's negated x then makes the turn the swap, `(-y, x) -> (y, x)`. Reading back undoes the turn.

An author writes a child of an isometric character on the side its unmirrored art faces: east, since the isometric archetype draws `w`, `nw` and `sw` as `e`, `ne` and `se` mirrored. One unit east on screen is logical `(0.5, -0.5)`; the child follows its character around:

```json
{ "name": "Hero", "prefab": "characters/player", "position": [4, 2] },
{ "name": "Sword", "parent": "Hero", "position": [0.5, -0.5], "components": [{ "type": "Sprite", "props": { "texture": "src/art/sword.png" } }] }
```

Facing east the sword stands at logical `(4.5, 1.5)`, one unit east of the hero on screen; facing west, at `(3.5, 2.5)`, one unit west, drawn mirrored. A flat scene is unchanged: its mirror still negates x, and ADR 0060's tests pass as they were.

**The stock archetypes.** No stock isometric scene or prefab has a child (`stock-body-mirror.test.ts` pins it), so no stock scene changes.

## Considered options

- **The swap composed into the frame's matrix**, as ADR 0060 composes the x mirror. Rejected: a swap is a reflection across the diagonal, which decomposes into a negated x scale and a quarter turn, so the child's art would turn 90°.
- **The whole child mirrored in render space** (project its pose to the screen, mirror it there, read it back). Rejected: a child's frame is in logical space, where its parent's rotation and scale already apply (ADR 0050), so the round trip would change every isometric child's placement, not only a mirrored one's.
- **The swap outside the parent's rotation and scale** (`T W R S`): the child stands at the screen's mirror image of where it would stand unmirrored, whatever its parent's scale. Rejected: it breaks the mirror down a hierarchy. A child's world rotation comes from its parent's frame mirrored from the inside (ADR 0060), so a turned child's own children would stand off the mirror image: a hand at local `(1, 0.5)` on an arm at `(1, 0)` turned 90°, under a hero at `(4, 2)`, would land at logical `(3, 3.5)` instead of `(5, 2.5)`. Inside the parent's frame, where ADR 0060 places the x mirror, the swap travels down every level.
- **Swapping under a negative y scale too** (a vertical mirror). Left out, as ADR 0062 left a vertical mirror out for bodies: no archetype turns upside down. A negative y scale still negates the logical y.
- **Mirroring the editor's reparent by the matrix's determinant alone.** Rejected: a root placed with a negative y or z scale flips its matrix without a mirror the engine reads, and the two would part.

## Consequences

`@waica/engine` exports `childWorldMatrix`, `childLocalMatrix`, `swapsChildAxes` and `ChildFrame`. In an isometric scene a child of a mirrored parent stands at its local position swapped, on the other side of the screen, where it stood at its logical x negated (the sword above, half a unit above its character); its local transform, its rotation and its drawing are as before. A flat scene, a 3D scene and an unmirrored parent place their children as before.

Left out: a parent rotated or scaled unevenly in an isometric scene. Its rotation and scale turn its children's positions in logical space (ADR 0050), which on screen is not the turn or stretch its art makes, so their mirror is the swap of its own logical axes, the screen's mirror only while it is not rotated and its x and y scale are equal. A vertical mirror, which still negates the logical y.
