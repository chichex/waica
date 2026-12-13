# A Tilemap ignores its entity's scale and rotation, when drawing as well

A Tilemap's mesh and its Tall Tiles hung from its entity's node, so they drew with the entity's scale and rotation. Its grid ignored both: `cellAt`, `cellBounds`, the Solids it derives (and so the Navigation Grid) and its light occluders all lay out cells at `origin + column * cellSize` (issue #386). A map at `scale: [2, 2, 1]` drew twice as large and collided at its own size; at `scale: [-1, 1, 1]` it drew mirrored and collided unmirrored, since ADR 0062 keeps a Tilemap's Solids on its grid so they still match `cellAt`. A Tilemap hung under a scaled, turned or mirrored parent did the same, because a child's node holds its world scale and rotation (ADR 0050, ADR 0060).

**The grid is the one truth** (decided 2026-12-13). What a Tilemap draws, what collides, what `cellAt` and `cellBounds` answer and what blocks light name the same cells, whatever its entity's scale and rotation, and whatever those of the entities it hangs under. Its entity's position still places the grid: the origin is `entity.position`, so a Tilemap child still moves with its parent and stands where its parent's frame puts it, a mirrored parent's included. Only the grid does not scale, turn or mirror.

**How it draws.** The mesh and the Tall Tiles hang from a **Grid Frame**, an `Object3D` under the entity's node whose world matrix is the node's world position and nothing else. three asks it for its world matrix like any node, on every frame and on every on-demand read, so nothing has to sync it, and a script that writes the entity's scale or rotation at run time changes nothing drawn. In an isometric scene the node stands at its projected point, so the frame does too, and the cells draw on the same diamonds as before. The frame is not a `Group`, so three still draws what hangs from it in the group order of the entity's node. Each Tall Tile's y-sort entry was at its cell's centre already; now it is drawn there too.

```json
{ "name": "Ground", "prefab": "tiles/ground", "position": [0, 0], "scale": [2, 2, 1] }
```

This map now draws, collides and answers cell queries at its own `cellSize`. One that was scaled on purpose writes the size into its cells instead:

```json
{ "name": "Ground", "prefab": "tiles/ground", "position": [0, 0], "overrides": { "Tilemap": { "cellSize": 2 } } }
```

That draws as the scaled map did, Tall Tiles included, and now collides where it draws. A map mirrored or turned on purpose is painted that way: its `cells` reordered. A scale that is not uniform has no equivalent, since cells are square.

**Validation.** `validate_project` warns `tilemap-transform-ignored` about a Tilemap whose entity has a `scale` other than `[1, 1, 1]` or a `rotation` (an angle that is not a whole turn), and names each entity it hangs under that has one: in a scene, through `parent`; in a prefab file, through its children; and on a scene instance whose prefab's children hold a Tilemap, through the instance and what it hangs under. The message says the engine ignores them and to set `cellSize` instead. A malformed transform stays an `invalid-entity-transform` error alone.

**The editor** needs no change. A 2D entity's inspector shows its position alone, and the transform gizmo is the 3D edit view's, where a Tilemap (a 2D component) cannot be. The brush paints through `cellAt`, which now names the cell under the pointer as it is drawn. Reparenting keeps an entity where it stands by rewriting its local transform, so a Tilemap moved under a scaled parent gets a compensating scale; the engine ignores both, and `validate_project` warns about them.

**The stock archetypes.** No stock Tilemap is scaled, turned or hung under a parent (the isometric `Ground` and `Walls`, in the demo, the dungeon and the cave), so no stock scene changes. `tilemap-transform-validation.test.ts` pins that for the platformer, top-down and isometric manifests.

## Considered options

- **The grid follows its entity's frame**: `cellAt`, `cellBounds`, the Solids and the occluders read in the entity's scale and rotation. Rejected by the decision above: a 2D Solid is an axis-aligned box or polygon in world units (ADR 0062 left the whole frame out of every body), so a turned grid could not be made of them; the Navigation Grid and the light occluder grid are one world-aligned lattice each; and every reader of `cellAt` would change.
- **Counter-transforming the mesh** with the inverse of its node's scale and rotation. Rejected: a zero scale has no inverse, and it would need a write every frame the entity's transform changes.
- **Hanging the art from the scene's root** and copying the entity's position into it each frame. Rejected: it leaves the entity's subtree (what traverses an entity's node, such as the editor's prefab stage, would miss it), and it needs a per-frame sync and its own visibility and teardown. The Grid Frame stays in the subtree and is placed by three itself.
- **Warning only**, leaving the drawing as it was. Rejected: a scaled map would still draw where it does not collide.

## Consequences

A scaled, mirrored or turned Tilemap, or one under such a parent, draws at its own size, unmirrored and unturned, where it collides. A Tilemap's merged mesh is no longer `node.children[0]`: it hangs, with the Tall Tile quads after it, from the Grid Frame at `node.children[0]`. The Grid Frame is internal, not exported. ADR 0062's left-out Tilemap placed mirrored now draws on its grid too.

Left out: the editor's reparenting still writes a compensating scale or rotation on a Tilemap (the engine ignores it, and the warning names it); a Tilemap's own Clip Target, which nothing stock gives one; and a warning for a scale or rotation a script writes at run time, which `validate_project` cannot see.
