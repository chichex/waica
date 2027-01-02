# `@waica/behaviors`

The curated game-feel library of [Waica](../../README.md): the components and
roles an archetype builds its characters, objects and levels from. Every one
is a plain `@waica/engine` `Component` (or a `defineRole` role) with
inspector params, so a prefab names it in JSON and a project can read its
source and write its own.

```sh
npm install @waica/behaviors   # a generated Project already depends on it
```

## The catalog

Space is the scene space a component runs in (ADR 0027): `2d`, `3d`, or
both. `validate_project` keeps each one out of the other space's scenes.

| Component or role | What it does | Space |
|---|---|---|
| `PlatformerMotor`, role `player` | Run and jump with coyote time, jump buffering and a jump cut. Walks up and down slopes with its feet on the surface and slides down steeper ones (ADR 0059). | 2d |
| `TopDownMotor`, role `player` | Eight-way overhead movement against Solids. Its starter graph has no `attack` state: add one, with its `input:attack` edges, to a Project that binds that Action. | 2d |
| `IsoMotor`, role `player` | Screen-relative movement on the isometric logical grid. | 2d |
| `CharacterMotor`, role `character` | Walk, run, roll and jump a kinematic `RigidBody`, on the world axes or relative to the Orbit Camera. | 3d |
| `Patrol`, role `patroller` | Walks back and forth along an axis. | both |
| `Chaser`, role `chaser` | Moves toward the player within its range. | both |
| role `npc` | A bystander: no driver, no input, harmless; with an `Interactable` it is a code-free villager. | both |
| role `enemy` | A 3D melee foe: patrols, chases, winds up, strikes, flinches and dies. | 3d |
| `Health` | Can be hurt and healed; the damage model (ADR 0003). See [Armor and shields](#armor-and-shields). | both |
| `MeleeAttack` | A short strike in front of the attacker. See [Melee attacks](#melee-attacks). | both |
| `Shooter` | Fires a projectile prefab on an Action press, or on its own at a player in range. See [Ranged attacks](#ranged-attacks). | both |
| `Projectile` | Flies straight on its own and hurts what it hits; a wall or its range ends it. | both |
| `Hazard` | Hurts what touches it; stompable from above. | 2d |
| `Collectible` | A pickup: adds to a stat, heals, then disappears; it can stay taken through a load and save the game. See [Pickups and the inventory](#pickups-and-the-inventory). | both |
| `Door` | Blocks the way until it opens, with or without a key. See [Doors and keys](#doors-and-keys). | both |
| `Interactable` | A line the player triggers with the interact Action. | 2d |
| `Dialogue` | A conversation on an `Interactable`: one line per interact press. See [Dialogue](#dialogue). | 2d |
| `SceneTransition` | Replaces the scene on overlap or interact, with an optional fade; with `autosave` it saves the game once the next scene loaded. | both |
| `Checkpoint` | The player respawns here after touching it. A Save keeps the active one, and with `autosave` touching it saves the game. | both |
| `Respawnable` | Remembers where its entity spawned and puts it back. | both |
| `OutOfBounds` | Kills or removes what falls below a height. | both |
| `Lifetime` | Destroys its entity after some seconds. | both |
| `Spawner` | Spawns a prefab every few seconds, up to a number alive at once. See [Spawners](#spawners). | both |
| `MovingPlatform` | Travels a path, carrying what stands on its `Solid` (2D) or `Collider` (3D) and pushing what it runs into. See [Moving platforms](#moving-platforms). | both |
| `ClickToMove` | Pointer-issued Move Orders over a Navigation Grid, which walks through one-way Solids but never steps down into one. | 2d |
| `SwingSparks`, `DamagePuff`, `DustPuffs`, `DustTrail` | Particle cues on a sibling `ParticleEmitter`. | 2d |

## 3D navigation

**New in 0.38.0:** Set `multiFloor: true` on a 3D `Chaser` or `Patrol` to route
between floors connected by stairs or ramps. It is off by default; those movers keep
the original planner and its XZ fallback distance. When enabled, each sampled
half-unit XZ cell keeps the **four lowest walkable floors**. A surface must be
within the mover's slope limit and have room for its `Collider`; contacts within
one step count as one support. A bridge and the path below it are separate floors.
If the goal cannot be reached, the mover takes the closest reachable point in 3D.

With `multiFloor: true`, a 3D `Chaser` or `Patrol` can also opt into:

- `dropHeight`: the maximum vertical drop, in world units. The mover walks off
  the edge and continues after landing.
- `jumpHeight` and `jumpDistance`: the maximum rise above take-off and the
  maximum horizontal distance, in world units. Set **both** to cross a gap or
  jump up a step too tall to walk. A jump can also cross a gap to a lower
  floor. It uses the body's gravity and never asks for more than the mover's speed.

These limits must be positive finite numbers representable by 3D physics. Without
limits the mover plans and walks as before. In 3D, `validate_project` warns when
limits are set without `multiFloor`; 2D ignores them. Both ends of a maneuver
must be fixed supports with room for the mover. Geometry grouped under a static
parent can support a maneuver; a collider carried by a moving parent cannot.
Walking wins ties: a complete route with a drop or jump must be shorter in the
ground plane than walking, or reach a goal that walking cannot. Maneuvers cost
the distance between cell centres.
If the search runs out of terrain work, it keeps the best verified walk. A Patrol
with maneuver limits resolves each rail end to the walkable floor nearest its
starting feet height at that end's XZ position.

For a project-owned mover, pass `{ multiFloor: true }` as the third argument to
`Route3d.follow` or `next` (add `stride` to that object if needed). The goal is a
world-space point at feet height (`feetOf` reads it from an entity). If you pass
maneuver limits to `next`, call it once per step for the selected mover: it can
commit a take-off. Multiply its returned input by the `speed` you passed (default
3); alignment and flight may return less than full input. If planning
directly, pass `{ from, to, multiFloor: true }` as the second argument to
`buildNavigationGrid3d`, and pass the goal's `feet` alongside its `x` and `y`
(world X and Z) to `lineIsClear` or `planRoute3d`. The start is already a `Foothold`.
A multi-floor waypoint carries `feet`; check height as well as planar distance
before advancing. Existing calls still use the original single-floor planner.

**Changed in 0.38.0:** Neither planner uses a `MovingPlatform` as ground. A mover
that used to cross a gap because a platform happened to bridge it now ends its
Route at the nearest reachable point instead. On fixed ground, the single-floor
planner still considers a platform that blocks the mover's clearance, while the
multi-floor planner checks clearance against fixed Colliders only.

Current limits:

- A mover already on a platform can start a plan without fixed support, just as
  if it were in the air. If no starting support is found, the single-floor planner
  tries straight ahead and the multi-floor planner returns an empty partial Route.
  Neither plans how to board, ride or leave a platform.
- Single-floor mode keeps its usual final approach: it can aim straight at a
  goal on a platform beside fixed ground in the last cell, just as it can aim at
  a goal beside a wall. This does not make the platform ground for a route across
  the gap. A cell can also sample fixed ground at its edge even when its center
  (the waypoint) overhangs a gap, whether or not a platform is there.
- In single-floor mode, a goal on fixed ground right behind a platform that stands
  in the goal's own cell is also aimed at in a straight line for that last cell:
  the mover walks up to the platform and stops against it.
- With `multiFloor` on, a straight stretch looks for floors along its centre line. A low kerb that only
  the side of the mover's `Collider` touches is not seen: where it lifts the mover
  into something overhead, such as a low bridge, the mover can stop against it.
  Keep kerbs under low ceilings clear of the walking line, or as wide as the mover.
- Put stacked surfaces in separate collider shapes. A single mesh Collider is queried
  through Rapier's acceleration structure, with one support per column from that
  shape; it cannot reveal another floor of the same mesh underneath.
- A landing too narrow to offer a walkable cell can yield a partial Route. A tread
  shorter than the character controller's 0.20 m landing width may be planned but
  cannot be climbed. Moving platform links and other movers are not part of route planning.
- Drop and jump trajectories are sampled at the fixed physics step. A thin
  obstacle can sit between samples. The controller still resolves collisions;
  a mover that misses the expected landing replans from its actual support.
  There is no steering to force a landing after a push and no new animation.
- A goal without room for the mover on its floor can yield a partial Route; a mover
  on a fifth floor has no node for that floor.
- Until its first plan, a mover without maneuver limits may take provisional
  steps toward the goal on XZ. A mover with limits waits for a verified route
  and waits until it lands before requesting another plan.
  Project-owned movers identify floors by feet height, not by a separate floor ID.

With more than two movers following Routes, `GameOptions.navigation3d.searches`
limits **searches per Simulation Step**: an integer from 1 to 4, default 1. For example, set it to 2 and four Chasers
that wake together get two searches on their first step and two on the next. The oldest
request goes first; ties use `Game.entities` order. With one or two followers, all
eligible searches run on the step they are requested, even both ends of a Patrol.

Only the search is scheduled. Movers still set velocity and turn during their own
update. They follow useful waypoints, or, without maneuver limits, try to go
straight before they have a Route.
A mover at the end of a partial Route stays put while its retry waits. Searches run
at the end of the requesting Simulation Step, so calls from `game.onUpdate()` share
the same budget as component updates. The next update can use the result. For example,
with the default budget the last of twenty simultaneous requests can be searched on
step 20 and use its detour on step 21.

A mover stepped from somewhere else, as from a `game.time` timer, asks outside the
updates of a step: it has no batch to share a budget with, so it plans at once.

**Changed in 0.38.0:** a mover used to plan inside its own update and walk its Route
in that same step. Now it walks it from the next step on, one sixtieth of a second
later, also when it is alone.

An unreachable goal is retried after `GameOptions.navigation3d.retrySteps` Simulation
Steps (a positive safe integer, default 60), or sooner if the goal moves more than one
unit, changes floor with `multiFloor` enabled, or the world's effective fixed
collision geometry changes. For example, removing an obstruction or moving a fixed
Collider attached to a Child can reopen a route; moving the art on a fixed root or
moving a body excluded from the grid does not. An
early retry still uses the search budget. Interrupting a Route discards its waypoints
but not its failed attempt; it waits rather than following the old path to the same
unreachable goal. Patrol remembers failure separately at each end of its rail.
Invalid values for either setting use its own default. 2D navigation is unchanged.

The search limit is per step, not per rendered frame. A catch-up frame can run up to
six steps, and a drop to two followers during that frame can release more searches
in the last step than the group budget allows. A `multiFloor` plan allows up to
65,536 work units for terrain queries, maneuver candidates and trajectory samples,
and looks for floors only where it samples. At that limit a direct walk keeps its
verified prefix; a grid search picks the closest node with a verified walk,
including nodes still waiting to be expanded. A maneuver is not taken if the
search runs out of work before proving it wins. The limit counts work, not
wall-clock time.

### Avoiding other movers

Set `avoidMovers: true` on each 3D `Chaser` or `Patrol` that should steer around
other opted-in movers and the character with the `player` role. Only the boolean
`true` enables it. It is off by default and ignored in 2D. An enabled mover with
no traffic in its way walks as before. The player does not yield automatically,
and crates and other bodies still interact through the character controller. One
that the mover goes through (`Collider.passesThrough`, of either of the two) is
not in its way: the mover neither leans aside nor waits for it.

Routes are still planned independently. While walking, a mover can keep its
ask, lean aside far enough to pass (the two navigation radii plus clearance),
or stand and wait; it never backs up.
The lean needs footing one step ahead; walls are still the controller's job.
If a lean makes almost no sideways progress, the mover skips that side for
this encounter and can try the other one without probing for walls.
After leaning, the mover asks for a new plan to the same goal from where it
stands, and waits if its turn is deferred. If it has waited about a second
without the blocker moving, it goes back to its original ask. A Chaser keeps
asking to walk, and a Patrol turns around if that ordinary walk is blocked.
The final approach to a take-off and the jump or drop itself are unchanged.

The check uses positions and velocity asks from the previous Simulation Step;
it keeps the original ask until that snapshot is available. It looks at most
three world units ahead and considers up to six nearby movers, closest first,
plus the player. When neither side is free and both movers see
each other before entering, the later mover in scene order yields. Two movers
already face to face inside a single-file passage can still get stuck there,
including if the passage is too long for them to see each other before entering.
Root motion and platform carry are only reflected in the previous step's pose.
Each mover checks up to 24 bucket entries, keeps up to six neighbors plus the
separately checked player, and shares 32 units across all candidate leans. A
local terrain scan, a collider visit, a body cast, and a centre ray each cost one
unit. If either budget runs out, the mover keeps its original ask, so the usual
physical blockage can remain. These limits count calls and collider candidates,
not Rapier's internal tree or mesh traversal.

In the Rapier test with 50 opted-in bodies (11 active drivers) over 25 steps,
the per-mover maxima were 24 bucket visits, six selected neighbors, and four
terrain queries: one local scan and three casts or rays. The terrain scan
visited at most three colliders; the highest footing cost was seven units.
Reproduce with `pnpm test packages/behaviors/src/mover-footing-3d.test.ts`.

Other limits of this local check:

- Movers first detected inside the clearance margin may not pass. Neighbor
  positions use entity origins, so horizontally offset Colliders can be
  missed, and a navigation radius can overstate a long body's sideways width.
- A reversal or a new goal can inherit the old corridor or yield. A side that
  failed is skipped for the rest of that encounter, even if another angle or
  newly opened space on that side would work.
- The footing check can reject leans under a low ceiling, on a walkable ramp,
  or atop a dynamic body. It checks the requested landing point; near an
  edge, a wall slide may leave the body beyond the support that was checked.
- The snapshot is taken in an after-physics update callback. An earlier callback
  that rewrites a velocity ask can make the snapshot disagree with what physics used.
- A mover counts as held when its last step made less than a tenth of its ask,
  measured in the world: on a platform that carries it back almost as fast as it
  walks, the mover behind it steers around it as if it stood still.
- In a passage a few millimetres wider than what two bodies need, a mover can
  stop for about a second at a time while it goes past a stationary one.
- Movers in a queue behind a held one can keep changing sides without passing.
- The two-mover single-file replay checks that both clear the opening, not that
  either goes all the way to its rail end.

## Armor and shields

Every hit goes through the target's `Health.damage(amount, source?)`: a
`MeleeAttack`'s, a `Projectile`'s, a `Hazard`'s and a project's own. Before
it lands, each component of the target that has a `modifyDamage(amount,
source?)` returns what is left of it, in the order they have on the entity.
Here armor takes a hit of 5 to 3, and a raised shield behind it to 0:

```ts
import { Component } from '@waica/engine'

export class Armor extends Component {
  static override componentName = 'Armor'
  defense = 2

  override modifyDamage(amount: number): number {
    return amount - this.defense
  }
}

export class Shield extends Component {
  static override componentName = 'Shield'
  raised = false

  override modifyDamage(amount: number): number {
    return this.raised ? 0 : amount
  }
}
```

- **A reduced hit** is a hit like any other. The `damage` event and the
  damage number carry what the components left.
- **A blocked hit** is one a component leaves at 0, below 0 or `NaN`. The
  components after it are not asked, so none can bring it back. It takes no
  health and does nothing a hit does: no invulnerability, blink, hurt sound,
  damage number or `hurt` signal.
- **`blocked`** goes out on `game.events` instead, with
  `{ entity, amount, source }`: who blocked, the damage the hit came with,
  and whatever struck. A hazard that keeps touching a target that blocks it
  tries again every step, and each try emits one.
- **Infinite damage asks nobody.** A fall out of bounds and a crush by a
  moving platform deal `Infinity`, so nothing blocks them.
- A hit on someone dead or invulnerable is ignored as always: no component
  is asked and nothing is emitted.

`isBlockedEvent` narrows the event's payload, which handlers receive as
`unknown`. For example, a clang where a blow is blocked, and the attacker
staggered:

```ts
import { StateMachine } from '@waica/engine'
import { isBlockedEvent } from '@waica/behaviors'

game.events.on('blocked', (payload) => {
  if (!isBlockedEvent(payload)) return
  game.audio.play('src/art/clang.ogg', { at: payload.entity })
  payload.source?.get(StateMachine)?.signal('stagger')
})
```

## Melee attacks

`MeleeAttack.strike(facing?)` lands one blow in front of the attacker and
returns who lost health: a target that blocked the blow is not among them.

**Who it hurts.** Every entity with a `Health` in the area whose layer the
attacker's own mask names: the `Hitbox` mask in 2D, the `Collider` mask in
3D. An orc whose mask is `["player"]` hurts the player and no other orc. An
attacker without a `Hitbox` (2D) or a `Collider` (3D) hurts every layer.

**Walls.** A blow goes through walls. With `blockedByWalls` on (off by
default), a target is safe when a wall crosses the straight line between the
two centres, so one that shows half its body around a corner may be safe:

| | 2D | 3D |
|---|---|---|
| The centres | The two `Hitbox`es', or the attacker's position without one. | The two `Collider`s', or the attacker's position without one. |
| What is a wall | Any `Solid`, a `Tilemap`'s cells included, but the two bodies' own. | Any solid `Collider` whose entity has no `Health`: neither another enemy in between nor a crate that breaks covers anyone. Nor does one the attacker's centre touches, such as the floor under an attacker without a `Collider`. |

A one-way `Solid` is a wall only where a ray stops at one: a blow coming
down onto its top is stopped, and one going up or sideways passes.

## Ranged attacks

A ranged attack is two pieces: a `Shooter` on whoever fires, and a
`Projectile` on the prefab it fires.

### `Shooter`

| Param | Default | Meaning |
|---|---|---|
| `projectile` | `''` | The prefab each shot spawns. It needs a `Projectile`. |
| `action` | `''` | The Action that fires it. `''` fires on its own while a player is within `range`. |
| `aim` | `'facing'` | `'facing'`: along the shooter's facing. `'player'`: at the nearest player within `range`, else along the facing. |
| `range` | `8` | How near a player must be to be aimed at, or to set an automatic shooter off. |
| `cooldown` | `0.5` | Seconds between shots. |
| `muzzle` | `0.6` | How far ahead of the shooter's centre a shot appears. |
| `shotSound` | `''` | Played at the shooter on every shot. |

The facing it fires along:

- In 3D, the yaw's forward, as for `MeleeAttack`.
- In 2D, the `PlatformerMotor`'s facing. Else the screen facing of a
  sibling that reports one (`TopDownMotor`, `IsoMotor`, `Patrol`), on the
  scene's logical plane. Else east, or west when the entity's x scale is
  negative: a turret at `"scale": [-1, 1, 1]` faces west.

The centre it fires from is the entity's origin in 2D, and its `Collider`'s
centre in 3D. A player is the entity whose `StateMachine` runs the `player`
role. `shooter.fire()` fires one shot from code, whatever the cooldown.

It runs after the `StateMachine` (`updateAfter`), so a shot leaves along the
facing the state code set that same frame. It warns once when it cannot
fire: no prefab set, a prefab that does not exist, one without a
`Projectile`, or one whose `Projectile` has no speed. It does not try that
prefab again until `projectile` changes, and it leaves no shot behind.
`validate_project` reports the other three before Play as
`shooter-without-projectile` (a prefab that does not exist is
`broken-prefab-ref`), and, in 2D, a prefab with a `Projectile` but no
`Hitbox`, whose shots would hurt nothing, as `projectile-without-hitbox`.

### `Projectile`

| Param | Default | Meaning |
|---|---|---|
| `speed` | `12` | Units per second. |
| `damage` | `1` | Health it takes from what it hurts. |
| `range` | `12` | How far it flies before it is gone. |
| `hitSound` | `''` | Played where it hits something. Running out of range and a blocked hit are silent. |

It flies straight and needs no physics body (ADR 0035). Each step it casts a
ray along its path with `game.query.ray`, so it never passes through a wall,
however fast it flies.

- **2D.** A `Solid` stops it. What it hurts is what its own `Hitbox` mask
  names: on an overlap with an entity that has a `Health`, it deals `damage`
  and is gone.
- **3D.** The first solid `Collider` along its path stops it. That entity
  takes `damage` when it has a `Health` and the shooter's `Collider` mask
  names its layer, the way `MeleeAttack` picks its targets. Sensors never
  stop it.

It never hits its own shooter. Its first step sweeps from the shooter's
centre, so a shot fired point-blank into a wall dies at the wall. A
`Projectile` placed in a scene by hand flies along its entity's facing.
`projectile.launch(direction, shooter?)` sends one from code. One whose
`speed` is 0 or less warns and is gone on its first step.

A target that blocks the hit ([Armor and shields](#armor-and-shields)) uses
the shot up all the same, but `hitSound` does not play. The `source` of that
`blocked` event is the projectile, not whoever fired it: read the
projectile's `shooter`.

The `Health` it hurts records the projectile as the damage source. The
top-down and isometric players' knockback reads it and pushes away from
where the shot hit. Nothing else is pushed: a shot does not knock back the
platformer player or anything in 3D, where `MeleeAttack` pushes with its
own `knockbackSpeed`. 2D art should face east: it is mirrored when the shot
flies left on screen, also in an isometric scene. A 3D shot turns its yaw
along the flight.

The platformer demo's turret, a cannon that fires west along the ground
while the player is within 7 units:

```json
{
  "waicaPrefab": 1,
  "type": "object",
  "components": [
    { "type": "Sprite", "props": { "width": 1, "height": 1, "color": 7166330 } },
    { "type": "Solid", "props": { "width": 1, "height": 1 } },
    { "type": "Shooter", "props": { "projectile": "objects/cannonball", "range": 7, "cooldown": 1.6, "muzzle": 0.7 } }
  ]
}
```

Its cannonball hurts the player and nothing else:

```json
{
  "waicaPrefab": 1,
  "type": "object",
  "components": [
    { "type": "Sprite", "props": { "width": 0.35, "height": 0.35, "color": 15167313, "layer": 3 } },
    { "type": "Hitbox", "props": { "layer": "projectile", "collidesWith": ["player"], "width": 0.3, "height": 0.3 } },
    { "type": "Projectile", "props": { "speed": 6, "range": 9 } }
  ]
}
```

A player's gun, as in the platformer example (`examples/platformer`), fires
`objects/bullet` on `shoot`, whose `Hitbox` names `enemy`:

```json
{ "type": "Shooter", "props": { "projectile": "objects/bullet", "action": "shoot", "cooldown": 0.2, "muzzle": 0.9 } }
```

Limits:

- A projectile flies straight: no gravity, no homing, no piercing.
- In 2D the ray finds `Solid`s, not `Hitbox`es. A very fast shot can pass a
  thin `Hitbox` between two steps: at 60 steps a second a shot covers
  `speed / 60` units per step, so keep that under the narrowest target.

## Pickups and the inventory

What the player carries is stats (ADR 0034). A pickup adds to a stat, and
whatever spends or reads it reads the stat. Stats are session-scoped, so what
the player picked up survives a scene change.

`Collectible` is the pickup. When its Hitbox mask (2D) or sensor Collider
(3D) reports an overlap, it:

1. adds `value` to `stat` (`''` counts nothing),
2. heals the collector by `heal` when the collector has a `Health`,
3. emits `collect` with the value on `game.events`,
4. records its name when it stays taken (below),
5. destroys itself, and saves the game with `autosave`.

| Param | Default | Meaning |
|---|---|---|
| `value` | `1` | How much it adds to `stat`. |
| `stat` | `'points'` | The stat it adds to. |
| `heal` | `0` | Health it gives back to the collector, capped at its max. |
| `remember` | `false` | Stays taken: neither a load nor entering its scene again brings it back. |
| `autosave` | `false` | Saves the game to the `auto` slot when taken; it stays taken too. |

Examples, as prefab components:

```json
{ "type": "Collectible", "props": { "value": 1 } }
{ "type": "Collectible", "props": { "value": 1, "heal": 1 } }
{ "type": "Collectible", "props": { "value": 1, "stat": "keys" } }
```

The first is a coin. The second is the top-down potion: it counts and gives
a heart back. The third is a key. Declare each stat in `src/stats.json`
(`"keys": 0`) and bind it in a UI piece (`🔑 {{keys}}`).
`validate_project` warns about a stat that is not declared
(`undeclared-stat`).

With `remember` (or `autosave`) a pickup stays taken (ADR 0037): its name is
recorded under its scene's name in `game.saves.data.collected`, which a Save
keeps, and once its scene loaded it goes again if the record names it. Only a
pickup its scene loaded with is recorded, so give such pickups names unique
in their scene; a spawned one (loot) never comes back anyway. The demos'
coins, potions, crates and the top-down key autosave and stay taken.

## Doors and keys

`Door` blocks the way until it opens. Opening destroys the door entity, so
the way is clear. It never changes scene: that is a `SceneTransition`.

What blocks the way is a sibling component:

- In a 2D scene, a `Solid`.
- In a 3D scene, a solid `Collider` (not a sensor), fixed because it has no
  `RigidBody`.

A door without one warns once and nobody can touch it.

| Param | Default | Meaning |
|---|---|---|
| `trigger` | `'touch'` | `'touch'`: opens when the player comes within `reach` of its Solid or Collider. `'interact'`: opens from the interact scan; needs a sibling `Interactable`, and works only for the top-down and isometric players (see Limits). |
| `key` | `''` | The stat that counts its keys. `''` needs no key. |
| `cost` | `1` | How many keys it asks for. |
| `consume` | `true` | Whether opening spends `cost` keys. |
| `reach` | `0.25` | How close, in world units, the player must come to touch it. `0` means contact. |
| `openStat` | `''` | A boolean stat that remembers the door is open. |
| `openSound` | `''` | Played where the door stood when it opens. |
| `lockedSound` | `''` | Played at the door when it refuses. |

The player is the entity whose `StateMachine` runs the `player` role.

**Locked.** Without enough keys the door refuses: it plays `lockedSound` and
emits `door-locked`, once per touch and once per interact press. A player
who keeps pushing opens it as soon as the key arrives. With
`trigger: 'interact'`, the sibling `Interactable`'s line is what a locked
door says.

**Open.** With the keys it spends them (when `consume`), sets `openStat`,
plays `openSound`, emits `door-open` and destroys itself. `door.open(by?)`
does the same from code, spending no key.

**Remembered.** A scene is rebuilt from its file when it loads again, and the
door comes back with it. With an `openStat`, a door that finds the stat
`true` when it spawns is gone on its first step, without a sound or an
event. A door that sees it turn `true` later opens. So a lever, a puzzle or a
boss's death opens a door by setting its stat. A Save keeps every stat, so
such a door also stays open after a load: the top-down gate uses `gateOpen`.

Both events carry `{ entity, by }`: the door, and the player who opened it
or was refused (absent when code or the stat opened it).

```ts
game.events.on('door-open', (event) => {
  const { by } = event as DoorEvent
  if (by) game.cameraEffects.shake({ intensity: 0.1, seconds: 0.2 })
})
```

The top-down demo's gate, a door that opens on interact with one key:

```json
{
  "waicaPrefab": 1,
  "type": "object",
  "components": [
    { "type": "Sprite", "props": { "texture": "waica:gate", "width": 1, "height": 1 } },
    { "type": "Solid", "props": { "width": 1, "height": 0.6 } },
    { "type": "Interactable", "props": { "line": "Locked. It needs a key.", "radius": 1.2 } },
    { "type": "Door", "props": { "trigger": "interact", "key": "keys" } }
  ]
}
```

A 3D gate that opens when the character walks into it holding a key:

```json
{
  "name": "Gate",
  "position": [0, 1, 6],
  "scale": [4, 2, 0.4],
  "components": [
    { "type": "Model", "props": { "shape": "box", "size": 1, "color": 9127187 } },
    { "type": "Collider" },
    { "type": "Door", "props": { "key": "keys", "openStat": "courtyardGate" } }
  ]
}
```

Limits:

- Without `remember` or `autosave`, a `Collectible` does not remember it was
  taken. A key in a scene comes back when that scene loads again, or a Save
  does.
- In 3D a door reaches around the box that holds its Collider. Only its yaw
  turns that box: a pitched or rolled door reaches around the unturned box.
- `trigger: 'interact'` needs the interact scan, which only the top-down
  and isometric player roles run. The platformer and third-person players
  never press it, so their doors use `'touch'`. In a 3D scene a door with
  `'interact'` warns once. `validate_project` reports such a door before
  Play as `door-interact-never-opens`: in 3D, in an archetype that registers
  no `Interactable`, and without a sibling `Interactable`.

## Spawners

A `Spawner` spawns its `prefab` every `interval` seconds: a nest, a pipe, a
summoning circle.

| Param | Default | What it does |
|---|---|---|
| `prefab` | `''` | The prefab it spawns. |
| `interval` | `3` | Seconds between spawns, counted only while it may spawn. |
| `max` | `3` | How many of its spawns may be alive at once. |
| `total` | `0` | How many it spawns in all, then it stops for good. `0` never stops. |
| `range` | `0` | It spawns only while a player is within this distance. `0` spawns whether or not one is. |
| `offset` | `[0, 0, 0]` | Where spawns appear, from the entity's position, on the world axes. z is ignored in 2D. |
| `spawnSound` | `''` | Played where each spawn appears. |

It may spawn while it has room for one more (`max`), spawns left (`total`)
and, with a `range`, a player near. Its timer runs only then, and the first
spawn comes as soon as it may. So a nest with `interval: 4` and `max: 3`
lets one out at once, then one every 4 s until three are alive. When one
dies, the next comes 4 s later.

A player is the entity whose `StateMachine` runs the `player` role. In 3D
the range is measured in 3D.

Each spawn is named after the spawner (`Nest-1`, `Nest-2`…), and the
spawner emits `spawn` on `game.events` with `{ spawner, entity }`.
`isSpawnEvent` narrows the payload, which handlers receive as `unknown`:

```ts
import { isSpawnEvent } from '@waica/behaviors'

game.events.on('spawn', (payload) => {
  if (isSpawnEvent(payload) && payload.spawner.name === 'Nest') console.log(`${payload.entity.name} hatched`)
})
```

From code, `spawner.spawn()` spawns one now, whatever the timer and the
limits; `spawner.spawns` is a snapshot of its spawns still alive, and
`spawner.spawned` counts them all. It warns once when it cannot spawn: no
prefab set, or a prefab that does not exist. It does not try that prefab
again until `prefab` changes. `validate_project` reports an
`offset` that is not three finite numbers, or a number outside the bounds
the inspector allows (an `interval` under 0.1, a `max` under 1), as
`invalid-spawner-param`.

The top-down demo's slime pool lets a blob out in front of it every 4 s, up
to three at once, while the player is within 6 units:

```json
{
  "waicaPrefab": 1,
  "type": "object",
  "components": [
    { "type": "Sprite", "props": { "texture": "waica:pool", "width": 1, "height": 1 } },
    { "type": "Solid", "props": { "width": 1, "height": 0.6 } },
    { "type": "Spawner", "props": { "prefab": "characters/blob", "interval": 4, "max": 3, "range": 6, "offset": [0, -1.2, 0] } }
  ]
}
```

Limits:

- It spawns at one point. It does not check that the point is free, so keep
  the `offset` clear of walls and of its own `Solid`.
- Spawns are the prefab as it is: no per-spawn overrides.
- A prefab that spawns itself would multiply without end, so the
  `Spawner`s of its spawns never spawn a prefab up their line. They warn
  once and spawn nothing. A nest that spawns nests stops at its own
  spawns. An egg that spawns hens that spawn eggs stops at the eggs.
  `validate_project` reports such a loop before Play as `spawner-loop`.
- Its counts live only while the scene runs. A scene loaded again starts
  them from zero.

## Moving platforms

A `MovingPlatform` moves its entity along a path (ADR 0042): a shuttle over
a pit, a lift, a block that goes round a square. In 2D it moves a `Solid`;
in 3D it moves a solid `Collider`, with no `RigidBody` needed.

| Param | Default | What it does |
|---|---|---|
| `path` | `[[4, 0]]` (2D), `[[4, 0, 0]]` (3D) | World-axis offsets from where it starts: `[x, y]` in 2D, `[x, y, z]` in 3D. Where it is placed is its first point. |
| `speed` | `2` | Units per second along the path. |
| `pause` | `0` | Seconds it stands at each point it reaches, the start included when it comes back to it. It sets off as soon as its scene starts. |
| `loop` | `false` | From the last point straight back to the start and round again, instead of back the way it came. |

So `[[4, 0]]` goes four units right and back, `[[0, 4]]` is a lift, and
`[[3, 0], [3, 3], [0, 3]]` with `loop: true` goes round a square. Every
Simulation Step moves it the same distance along its path, so it travels
the same way on every run.

Moving, its `Solid` carries the player standing on it, sideways, up and
down, and pushes a player it runs into out of its way. A player it pushes
against another Solid with no room left is squashed: it takes lethal damage
to its `Health`, and dies like any other death (a player in its
invulnerability window survives, and the platform passes over it). A
one-way `Solid` moves too: the player jumps up through it, stands on it and
rides it, and drops through it with down and jump; it never pushes or
squashes. What rides is a `PlatformerMotor`; a component of a project's own
rides by implementing `getSolidRider()` (see the engine README).

The platformer archetype's `tiles/shuttle` is a solid platform four units
right and back, and its `tiles/lift` a one-way platform four units up and
down:

```json
{
  "waicaPrefab": 1,
  "type": "tile",
  "components": [
    { "type": "Sprite", "props": { "width": 3, "height": 0.25, "color": 16032353 } },
    { "type": "Solid", "props": { "width": 3, "height": 0.25, "oneWay": true } },
    { "type": "MovingPlatform", "props": { "path": [[0, 4]], "speed": 1.5, "pause": 1 } }
  ]
}
```

The editor edits the path one row of x and y per point, with buttons that
add a point and drop the last. `validate_project` reports a `path` that is
not a list of at least one `[x, y]` pair of finite numbers, a `speed` or
`pause` outside the bounds the inspector allows (a `speed` under 0.25), and
a `loop` that is not true or false, as `invalid-moving-platform-param`.
Until it is fixed, the platform travels the path the inspector shows: a
missing or non-numeric coordinate reads as 0, so a point `[2]` is `(2, 0)`.
In 2D a jump keeps only the player's own speed, a rider on two platforms is
carried by both, and a platform carries no `Solid`. A script that needs to
carry riders on a `Solid` can call `moveSolid` from `@waica/engine`.

### 3D lifts and shuttles

Add these components to a 3D entity for a lift that rises four units, waits
one second and comes back. Add a `Model` to make it visible.

```json
[
  { "type": "Collider", "props": { "size": [3, 0.4, 3] } },
  { "type": "MovingPlatform", "props": { "path": [[0, 4, 0]], "speed": 2, "pause": 1 } }
]
```

Use a solid box, sphere, capsule, cylinder or convex hull; a triangle `mesh`
and a sensor do not work as platforms. The platform translates but does not
turn. It carries characters and dynamic bodies and pushes bodies it reaches.
A rider stopped sideways by a wall stays against it while the platform slides
underneath. On a diagonally rising platform, the rider can still move up along
that wall. A platform moving down and sideways can push a grounded character
sideways without pushing them into the floor. If the platform would squeeze a
body against a wall, ceiling or floor, the entire Simulation Step's platform
move is rejected, including any carry or push from that attempt. It retries
next step from the same place on its path, without making up the time it
waited. Walking and jumping keep working; a jump keeps only the character's
own velocity.

`validate_project` checks the effective path in the scene's space, including
instance overrides. In 3D, an invalid path or invalid speed, pause or loop
leaves the platform still. The selected platform's path is drawn in the 3D
edit viewport, and `inspect_runtime` reports its offset, target point, direction
and remaining wait. In TypeScript, use `MovingPlatform<PathPoint3D>` to set
an XYZ `path`; plain `MovingPlatform` retains its `[x, y][]` path type.

Keep paths clear of fixed level geometry and other platforms. If a single
Simulation Step crosses a corner, the squeeze check follows each leg, but
Rapier integrates the net move in a straight line. Leave room on both sides
of tight corners to avoid unexpected contacts. Several tightly
packed bodies, stacked riders or competing platforms can block a move that
would fit if all the bodies were solved together. A prefab child can follow
its own path; avoid also animating the parent while it does. Navigation does not plan
around or onto platforms. In both spaces the path starts afresh on scene load;
writing the entity's position from a script is not a platform move.

Known limits of a platform that pushes a character from the side:

- A platform pushes out of the first face that touches. One with an inner corner
  (an L-shaped pusher) that moves diagonally onto a character can leave its
  second face inside the character for a step, and the character pops out.
- An edge that passes less than a centimetre under the top of a character's
  capsule waits instead of pushing it aside.
- A fast platform that clips the side of a character's rounded top moves it
  farther than it needs to get clear, never through a wall.
- A character being pushed along the floor reads `grounded` as false on some
  steps, and the platform can lose a step at the foot of a steep walkable ramp.
- A two-point path whose leg is shorter than a fifth of one step's travel
  (0.02 units at speed 6) ends some steps at the wrong end of it.

## Dialogue

A `Dialogue` turns an `Interactable` into a conversation. It goes after
the `Interactable` on the same entity, and warns when there is none. Each
interact press shows its next line in the NPC's speech bubble (the
`npc-bubble` piece, or the `npc-line` screen piece when a project has no
bubble). The press after the last line closes the bubble, and the
"Press E" prompt comes back.

| Param | Default | What it does |
|---|---|---|
| `lines` | `[]` | What it says, one line per press. Empty: it says the `Interactable`'s `line`, as before. |
| `after` | `'restart'` | Once heard to the end: `'restart'` starts the next conversation from the top; `'last'` makes it just the last line. |

Hearing the last line ends the conversation. Once that line is on screen,
the `Dialogue` emits `dialogue:end` on `game.events` with
`{ speaker, player }`, so a handler may remove the speaker or swap the
scene. Walking out of the `Interactable`'s radius mid-conversation breaks
it off: the next press starts it over, and nothing is emitted. `dialogue.finished` counts the
times it was heard to the end, and `dialogue.talking` tells whether a
conversation is under way.

`isDialogueEndEvent` narrows the event's payload, which handlers receive as
`unknown`. For example, a villager that hands over a key once heard to the
end:

```ts
import { isDialogueEndEvent } from '@waica/behaviors'

game.events.on('dialogue:end', (payload) => {
  if (isDialogueEndEvent(payload) && payload.speaker.name === 'Villager') game.stats.set('keys', 1)
})
```

The isometric demo's villager, a prefab whose `Dialogue` has no lines,
gets its conversation from a scene override:

```json
{
  "name": "Villager",
  "prefab": "characters/villager",
  "position": [6, 9],
  "overrides": {
    "Dialogue": {
      "lines": [
        "The water sparkles, but it blocks the trail.",
        "They say the door in the far corner leads down into a cave.",
        "Mind the orc on your way."
      ]
    }
  }
}
```

Limits:

- Lines are plain text: no choices, no speaker names, no typewriter effect.
- It runs where `Interactable` runs: in 2D scenes.
- Every press fires the entity's `onInteract`, the closing one included.
  So a `SceneTransition` with `trigger: 'interact'` on the speaker swaps
  the scene on the first line. To leave after the conversation, swap it
  from a `dialogue:end` handler.
