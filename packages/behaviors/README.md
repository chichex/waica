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
| `Dialogue` | A conversation on an `Interactable`: one line per interact press. See [Dialogue](#dialogue). | 2d |
| `SceneTransition` | Replaces the scene on overlap or interact, with an optional fade. | both |
| `Checkpoint` | The player respawns here after touching it. | both |
| `Respawnable` | Remembers where its entity spawned and puts it back. | both |
| `OutOfBounds` | Kills or removes what falls below a height. | both |
| `Lifetime` | Destroys its entity after some seconds. | both |
| `ClickToMove` | Pointer-issued Move Orders over a Navigation Grid. | 2d |
| `SwingSparks`, `DamagePuff`, `DustPuffs`, `DustTrail` | Particle cues on a sibling `ParticleEmitter`. | 2d |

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
