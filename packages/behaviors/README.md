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
| `Collectible` | A pickup: adds to a stat, heals, then disappears. See [Pickups and the inventory](#pickups-and-the-inventory). | both |
| `Door` | Blocks the way until it opens, with or without a key. See [Doors and keys](#doors-and-keys). | both |
| `Interactable` | A line the player triggers with the interact Action. | 2d |
| `SceneTransition` | Replaces the scene on overlap or interact, with an optional fade. | both |
| `Checkpoint` | The player respawns here after touching it. | both |
| `Respawnable` | Remembers where its entity spawned and puts it back. | both |
| `OutOfBounds` | Kills or removes what falls below a height. | both |
| `Lifetime` | Destroys its entity after some seconds. | both |
| `ClickToMove` | Pointer-issued Move Orders over a Navigation Grid. | 2d |
| `SwingSparks`, `DamagePuff`, `DustPuffs`, `DustTrail` | Particle cues on a sibling `ParticleEmitter`. | 2d |

## Pickups and the inventory

What the player carries is stats (ADR 0034). A pickup adds to a stat, and
whatever spends or reads it reads the stat. Stats are session-scoped, so what
the player picked up survives a scene change.

`Collectible` is the pickup. When its Hitbox mask (2D) or sensor Collider
(3D) reports an overlap, it:

1. adds `value` to `stat` (`''` counts nothing),
2. heals the collector by `heal` when the collector has a `Health`,
3. emits `collect` with the value on `game.events`,
4. destroys itself.

| Param | Default | Meaning |
|---|---|---|
| `value` | `1` | How much it adds to `stat`. |
| `stat` | `'points'` | The stat it adds to. |
| `heal` | `0` | Health it gives back to the collector, capped at its max. |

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
boss's death opens a door by setting its stat.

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

- A `Collectible` does not remember it was taken. A key in a scene comes back
  when that scene loads again.
- In 3D a door reaches around the box that holds its Collider. Only its yaw
  turns that box: a pitched or rolled door reaches around the unturned box.
- `trigger: 'interact'` needs the interact scan, which only the top-down
  and isometric player roles run. The platformer and third-person players
  never press it, so their doors use `'touch'`. In a 3D scene a door with
  `'interact'` warns once.
