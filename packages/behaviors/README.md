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
| `Hazard` | Hurts what touches it; stompable from above. | 2d |
| `Collectible` | A pickup: adds to a stat, then disappears. | both |
| `Interactable` | A line the player triggers with the interact Action. | 2d |
| `SceneTransition` | Replaces the scene on overlap or interact, with an optional fade. | both |
| `Checkpoint` | The player respawns here after touching it. | both |
| `Respawnable` | Remembers where its entity spawned and puts it back. | both |
| `OutOfBounds` | Kills or removes what falls below a height. | both |
| `Lifetime` | Destroys its entity after some seconds. | both |
| `Spawner` | Spawns a prefab every few seconds, up to a number alive at once. See [Spawners](#spawners). | both |
| `ClickToMove` | Pointer-issued Move Orders over a Navigation Grid. | 2d |
| `SwingSparks`, `DamagePuff`, `DustPuffs`, `DustTrail` | Particle cues on a sibling `ParticleEmitter`. | 2d |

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
- Its counts live only while the scene runs. A scene loaded again starts
  them from zero.
