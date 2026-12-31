# A moving Solid carries what stands on it and pushes what it runs into

> The 2D rules here still stand. Issue #506 adds a 3D form of `MovingPlatform`
> using a `Collider`, with a different rule for a blocked move. See the
> [3D lifts and shuttles guide](../../packages/behaviors/README.md#3d-lifts-and-shuttles).

A 2D platformer level could not hold a platform that moves: a `Solid` is static geometry, and a project script that moved one by its entity's position slid it out from under a player standing on it, or into a player beside it, where the solver's pre-overlap rule let the player fall through it. Issue #315 adds moving platforms to the engine's hand-rolled 2D solver, the one ADR 0036 extended with one-way Solids and slopes, for the platformer first and the #302 game.

**Moving a Solid is the solver's; where it goes is a behavior's.** The engine exports `moveSolid(solid, dx, dy)`, in `solid-move.ts`. It moves the Solid's entity along x, then along y, and after each axis move it deals with every body that takes part:

- **Carry.** A body that stood on the Solid before the move (clear of it, and on it once lowered by the 1/64 underfoot margin) moves by the same displacement, stopped by every other Solid. A carried body stopped by a wall stays there and the platform moves on under it.
- **Push.** A body the move took the Solid into, from outside it, is pushed along the move by the least distance that clears it, stopped by every other Solid. A platform rising under the body standing on it pushes it up, so carrying up is a push.
- **Squash.** A pushed body that another Solid stops before it is clear stays there, inside the moved Solid: squashed. `moveSolid` returns the squashed entities.
- **Left alone.** A body already inside the Solid when the move starts, and one passing through it (a one-way platform it drops through), is not carried or pushed, like the pre-overlap rule of every other move: it falls out.

The bodies are the components that opt in through a seam, `getSolidRider()` (`SolidRiderProvider`), which returns the same `{ entity, body, passThrough }` the solver's other helpers take, or null. `PlatformerMotor` opts in with its hitbox and its drop-through set. Nothing else does yet: `DynamicBody`, the chaser's 2D body and the top-down and grid motors are neither carried nor pushed.

`MovingPlatform` (`@waica/behaviors`, 2D) moves its entity along a path, through `moveSolid` when the entity has a `Solid`, and deals lethal damage (`damage(Infinity)`) to the `Health` of each body it squashes.

**A one-way Solid moves too.** It keeps ADR 0036's rule, judged relative to the platform: it stops only what comes down onto it from outside it. So it carries what stands on it, and rising, it lifts a body it moves into from above onto its top; moving sideways or down, it pushes nothing, and a body it overlaps passes through it. It never squashes: a rider it cannot lift past a ceiling stays inside it and falls out. A player drops through a moving one-way platform with down and jump, as through a still one: the platform is in the motor's drop-through set, so it neither carries nor pushes the dropping player.

**The path is a list of points from where the platform starts.** `MovingPlatform.path` is a list of `[x, y]` offsets from where the platform is placed, which is its first point; `speed` (units per second), `pause` (seconds it stands at each point it reaches; it sets off as soon as its scene starts) and `loop` (from the last point straight back to the start, instead of back the way it came) complete it. The default, `[[4, 0]]` at speed 2, is Patrol's two points and a speed, so the common case needs no more than a distance; a lift is `[[0, 4]]`, and an L or a square is more points. The editor edits the list with a new `vector2-list` param kind (one x and y row per point, with buttons to add a point and drop the last), and `validate_project` reports a path that is not at least one pair of finite numbers, a `speed` or `pause` outside its bounds or a `loop` that is not true or false as `invalid-moving-platform-param`.

**Determinism.** Every Simulation Step advances the platform `speed × SIMULATION_STEP` along its path, its position computed from its start and its place on the path, never accumulated from its own moves, and snapped onto each point it reaches; a pause counts down in steps. `moveSolid` reads only positions. A platform and its riders update in entity order: whichever comes first, the rider stays on the platform on every step (the tests run both orders), and the same scene plays the same way on every run.

**3D: `CharacterMotor` does not carry a rider.** Every kinematic `RigidBody` is a character that the character controller moves under gravity (ADR 0028), so 3D has no moving-platform body to stand on yet. Carrying would need a body kind for it and the controller adding the displacement of the body under its feet each step; that is its own issue, so it is left out.

## Considered options

- **The rider pulls itself along** (the motor adds the displacement of the platform it stood on). Rejected: it depends on update order, a step late when the platform moves after the rider, and a push from the side needs the platform to act anyway.
- **A path on the Solid itself** (`Solid.path`). Rejected: a Solid is static geometry that Tilemaps derive too, and the carrying rules are for any Solid a script moves (a sliding gate, a crusher), not only one that follows a path.
- **Two points and a speed, Patrol's rail.** Rejected as the authored form: it cannot make a loop or an L, and Patrol's rail is centred on its start, while a platform is placed at one end of its travel. The list's one-point default covers it.
- **Stopping the platform at a squash, or pushing the body out sideways.** Rejected: lifts in step with each other are level design, a stoppable platform is a door the player can hold, and pushing sideways can put the body through a wall. A squash kills, as in most platformers, through `Health`, so the death goes through the usual death flow, invulnerability included: a body in its invulnerability window survives and the platform passes over it.
- **Keeping the platform's velocity on a jump off it.** Left out: a jump off a moving platform keeps only the motor's own velocity, as on still ground.

## Consequences

`@waica/engine` exports `moveSolid`, `isSolidRiderProvider` and `SolidRiderProvider`, and `ParamSpec.kind` gains `vector2-list`. `PlatformerMotor` gains `getSolidRider()`. `@waica/behaviors` exports `MovingPlatform` and `PathPoint`. The platformer archetype registers `MovingPlatform` and adds the `tiles/shuttle` (a solid platform four units right and back) and `tiles/lift` (a one-way platform four units up and down) prefabs; its demo scene replaces the still platform over the pit with a shuttle and adds a lift by the left wall up to a new coin, Coin-7. A project created earlier keeps its own scene and prefabs.

A platform moved by setting its entity's position, as before, still carries and pushes nothing. Each `moveSolid` call carries on its own, so a body standing on two moving Solids at once is carried by both, and Solids do not carry Solids (a crate with a `Solid` on a shuttle stays behind). The Navigation Grid rasterizes a moving Solid where it stands when a plan builds the grid. A squash with no `Health` beside the body leaves it inside the platform to fall out, so a project without `Health` on its player gets no crush. Rapier in 2D (#209) would have to keep these semantics.
