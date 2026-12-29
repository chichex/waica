# 2D movement reads its Solids from an index that is told of changes

Every 2D mover tested every Solid of the scene on every step, however far away (issue #397). `resolveSolidAxis` read them with `sceneSolids`, which walks every entity and all its components, once per axis. The grid the Spatial Queries use (`createSolidBroadphase`) does not serve: it is built from scratch on every query, and it leaves out bodies the solver tests.

**The Game keeps one index of the live scene's Solids.** `SolidIndex` (engine, `solid-index.ts`) files each Solid in the cells of a uniform grid, with the Spatial Queries' cell arithmetic (`cellRange`, `eachCell`). `nearSolids(entity, bounds)` returns the Solids that may touch something inside `bounds`, in `sceneSolids`' order: entities as they spawned (three's node id), an entity's direct Solid first, then its sources' in component order. The exact test stays the solver's, so an extra candidate changes nothing and only a missing one would. `resolveSolidAxis` reads the Solids around its whole move, which gives the index to `GridMotor`, the Chaser's 2D body and `moveSolid` without touching them. `DynamicBody` also asks it whether it starts inside a Solid; the way out may be as long as a wall is thick, so the recovery itself still reads them all. `PlatformerMotor` reads once per step, around everywhere the step can put its hitbox (ADR 0059).

**It is told of changes; it never looks for them.** A change marks its entity, and the next read, in the middle of a step too, files that entity again. Every way a Solid changes, and how it is noticed:

| Change | How the index notices |
|---|---|
| The entity's position: `x =`, `set`, `copy`, `add`, `moveSolid`, a Parent, a loaded save | Watched: every one of them writes `x` or `y` of the same `Vector3` |
| The Solid's `shape`, `width`, `height`, `offsetX`, `offsetY` or `entity` | Watched |
| `oneWay` | The solver reads it on contact |
| A negative x scale, a flipped Clip Target | Nothing to notice: a Solid is filed where it stands both unmirrored and mirrored (ADR 0062) |
| The scene's projection | `Entity.setProjected` tells, since `position` becomes another object |
| `Entity.add`, `Entity.destroy` | They tell |
| A Tilemap's cells, solid tiles, one-way tiles, size or cell size | The Tilemap tells when it replaces its Solids |
| A component spliced out of `components` | A candidate counts only while its component is still on its entity |
| The `points` of a polygon, reassigned or edited in place | Never filed: compared on every read |
| The list of a game's own `SolidSource`, or of a Tilemap subclass with its own `solids()` | Asked for and compared on every read |
| Another scene | The index is emptied after the unload; the next read files whatever outlived it |

**Watching is per instance.** The index turns the `x` and `y` of an entity's position, and the fields above of its Solid, into accessors on that object (`property-watch.ts`), the first time it files the Solid. The object stays the same one, so a game that kept `entity.position` still holds it, and it reads and enumerates as before. An accessor on the `Solid` class would not do: `class Wall extends Solid { width = 3 }` defines its field on the instance and hides it. An entity with no Solid keeps its plain `Vector3`, and writing it costs what it did. A write to a watched one adds a comparison and, when the value changed, a mark; the filing happens once, on the next read. Until something moves among Solids, nothing is watched. Two costs come with it: reading a watched property goes through an accessor as well, and a Tilemap's cells are Solids like any other, so the first read after a map is rebuilt watches each of its new ones.

**What is not filed is compared.** Polygons, a game's own sources, Solids that cover more than 256 cells or have no finite size, a Solid that stands on another entity and one with a computed field stay out of the grid. A read takes the bounds of each and passes on only the ones near, so a far one never reaches the solver. That comparison grows with their number; the filed ones cost nothing from afar. Bounds that are not finite, or cover more than 256 cells, read the full list.

**The size of a cell** is the median of the larger sides of the first Solids that have one, and lasts as long as the scene.

## Considered options

- **Checking every Solid for changes on each read.** Always right with no hook anywhere, but each read walks every Solid, which is the cost the issue removes. Rejected.
- **Building the grid once per step.** A Solid moved in the middle of a step, by `moveSolid` or a script, would be read where it was. Rejected.
- **A `Proxy` around `components` or `points`.** It would notice the last unnoticed change below, but every read of the two would pay for it. Rejected.
- **Notices for `scale` and `flipX`.** A game's own Clip Target has nowhere to send them. Covering both forms needs none.

## Accepted risks

- **A Solid put in with `components.push`** instead of `Entity.add` is not noticed, and may stop nothing. It was never supported: it gets no `entity` nor `game`. The README says so.
- **A body that grows or shifts between the two ends of a move** can pass through a Solid, since `resolveSolidAxis` reads the Solids around those two ends. No stock body does it. One that does passes `solids`; `SolidAxisOptions.body` and the README say so.
- **Reordering `game.entities` by hand** does not reorder contacts, and an entity taken off that list without `destroy` keeps its Solid. Neither of these two lets a body through.
- **A scene whose first Solids are far smaller than the later ones** compares the later ones on every read, when they cover more than 256 cells.

## Consequences

`@waica/engine` exports `nearSolids`. `Game.solidIndex` is package-internal, like `physics`. The `solid-movers` benchmark runs the same movers among 10 and among 500 still Solids.

Left as they were: the Spatial Queries, trigger dispatch (#70), the Navigation Grid and 3D. `walkSolidSlopes` called with no `solids` still reads the full list; no stock mover calls it so. `moveSolid` still looks for the bodies it carries in every component of every entity (`ridersOf`), so its own cost still grows with the scene.
