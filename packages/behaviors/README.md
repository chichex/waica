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
| `PlatformerMotor`, role `player` | Run and jump with coyote time, jump buffering and a jump cut. | 2d |
| `TopDownMotor`, role `player` | Eight-way overhead movement against Solids. | 2d |
| `IsoMotor`, role `player` | Screen-relative movement on the isometric logical grid. | 2d |
| `CharacterMotor`, role `character` | Walk, run, roll and jump a kinematic `RigidBody`, on the world axes or relative to the Orbit Camera. | 3d |
| `Patrol`, role `patroller` | Walks back and forth along an axis. | both |
| `Chaser`, role `chaser` | Moves toward the player within its range. | both |
| role `npc` | A bystander: no driver, no input, harmless; with an `Interactable` it is a code-free villager. | both |
| role `enemy` | A 3D melee foe: patrols, chases, winds up, strikes, flinches and dies. | 3d |
| `Health` | Can be hurt and healed; the damage model (ADR 0003). | both |
| `MeleeAttack` | A short strike in front of the attacker. | both |
| `Shooter` | Fires a projectile prefab on an Action press, or on its own at a player in range. See [Ranged attacks](#ranged-attacks). | both |
| `Projectile` | Flies straight on its own and hurts what it hits; a wall or its range ends it. | both |
| `Hazard` | Hurts what touches it; stompable from above. | 2d |
| `Collectible` | A pickup: adds to a stat, then disappears. | both |
| `Interactable` | A line the player triggers with the interact Action. | 2d |
| `SceneTransition` | Replaces the scene on overlap or interact, with an optional fade. | both |
| `Checkpoint` | The player respawns here after touching it. | both |
| `Respawnable` | Remembers where its entity spawned and puts it back. | both |
| `OutOfBounds` | Kills or removes what falls below a height. | both |
| `Lifetime` | Destroys its entity after some seconds. | both |
| `ClickToMove` | Pointer-issued Move Orders over a Navigation Grid. | 2d |
| `SwingSparks`, `DamagePuff`, `DustPuffs`, `DustTrail` | Particle cues on a sibling `ParticleEmitter`. | 2d |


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

### `Projectile`

| Param | Default | Meaning |
|---|---|---|
| `speed` | `12` | Units per second. |
| `damage` | `1` | Health it takes from what it hurts. |
| `range` | `12` | How far it flies before it is gone. |
| `hitSound` | `''` | Played where it hits something. Running out of range is silent. |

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
