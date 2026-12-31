# @waica/archetype-third-person

A 3D third-person adventure archetype for [Waica](../../README.md): an orbit
camera behind the Knight, camera-relative movement, run, roll and melee
combat against Skeleton Warriors, checkpoints, and a dungeon courtyard demo
built from CC0 KayKit art.

```sh
npx @waica/cli            # New project → 3D → Third person
```

## What you get

- **The orbit camera.** The scene's perspective `camera` block follows the
  Player (`follow`, `distance`, `pitch`, …; ADR 0031). Click the game to
  lock the pointer and orbit with the mouse; `Q`/`E` and the right stick
  orbit too, and the wheel zooms. A wall between the Player and the camera
  pulls the camera in front of it.
- **Camera-relative controls.** `CharacterMotor.relativeTo: 'camera'`:
  `W` walks away from the camera. `Shift` runs, `C` rolls (invulnerable while
  it lasts), `Space` jumps, a click or `J` attacks.
- **Animation.** The Knight's idle, walk and run play one `Locomotion`
  blend (ADR 0033): `Idle`, `Walking_A` and `Running_A` mixed by the planar
  speed the `character` role writes to the Animator, so a half stick walks
  slowly without its feet sliding and walk turns into run smoothly. The
  attack and the dodge fade in over 0.05 s, the death over 0.3 s. The
  dodge's `Dodge_Forward` carries the Knight's root 0.25 forward, and its
  `rootMotion: true` (ADR 0046) moves the Knight by it on top of the
  motor's roll, so the mesh stays on the capsule instead of sliding back
  as the roll ends. A roll faces its way from its first step.
- **Combat.** `MeleeAttack` strikes a box in front of the Knight's yaw;
  skeletons (the `enemy` role) patrol, chase, wind up, strike, flinch and
  die. They patrol and chase around the columns and up the platform's step
  (a Route over the 3D Navigation Grid, ADR 0038). Hits push back and blink
  the model; a hit on the Knight also shakes the camera (`HitShake`).
- **Checkpoints.** Touch a banner hung on a wall to make it your respawn
  point; dying fades out and back in on the floor in front of it with full
  health (the Checkpoint's `spawnOffset`). Touching one also autosaves
  (`autosave: true`, ADR 0037): reload the page or reopen the desktop app
  and the Knight starts at that banner, with it active.
- **The demo.** A walled courtyard with columns, wall torches (Point
  Lights), a spot light hanging over its centre, three skeletons, each with
  the sword its prefab holds in its hand (the Gate's blade gilded by a
  child override, ADR 0061), two checkpoint banners on the side walls and the
  goal chest on a raised platform: reach it to win. The blank start is a
  ground plane, a Sun and the playable Knight.

## Shadows

Demo and blank explicitly use
`render.shadows: { quality: 'medium', maxDistance: 40, maxLights: 2 }`.
Every Model casts/receives. The Sun always casts, and of the four demo torches
and the courtyard spot, the two that matter most to where the Knight stands
(ADR 0067): the others still light the yard. Walk away from a light and its
shadow fades out before the next one fades in. Remove `maxLights` for every
shadow at once, or raise it up to 4. On an integrated AMD GPU at 1080p the demo
takes 15.1 ms a frame with 2, 13.3 with 1 and 19.2 without a limit. Static and
animated glTF assets retain their materials and gameplay.

Profiles (Sun / PointLight per face / SpotLight): Low 1024²/256²/512²,
Medium 2048²/512²/1024², High 4096²/1024²/2048². Set `render.shadows.quality: 'off'` to restore the previous
shadow-free image/cost. Existing 3D scenes change; 2D projects do not.

Sun follows the active camera within finite reach. Torch shadows use the smaller
of lighting distance and shadow reach, without shortening illumination. The
courtyard spot (`Courtyard Spot`, 5 above the yard's centre, shining straight
down in a cone of 35° half-angle, distance 12, shadows at their defaults) shades the floor it
lights and whoever crosses it; its shadow reaches 12 along its axis, the whole
way to the floor. Each PointLight can add six views, the spot one and the Sun
one, hence 13 at most with two lights at once and 26 without the limit. No
FPS-based light caps or universal frame-rate guarantee are introduced.

The editor's viewport shows every shadow, whatever the limit; Play follows it.

The editor exposes scene quality/reach and nullable per-light overrides. `null`
inherits the scene, not zero; resetting an instance to its prefab is separate.
See the [engine format](../engine/README.md#3d-shadows-and-migration) and
[benchmark notes](../bench/README.md). WebGPU remains unverified on this host;
its two external evidence gates were withdrawn from this delivery by the user,
not marked as passing. Implementation and strict tests remain available.
Automatic CI requires the new visual shadow checks on WebGL2; request their
strict WebGPU counterparts with `pnpm test:e2e --webgpu-shadows`. Legacy backend
checks run on both APIs locally and in the WebGPU Release Gate; pull request CI
runs WebGL2 alone (ADR 0054).

## Controls

| Action | Keys | Gamepad |
|---|---|---|
| Move | WASD, arrows | left stick |
| Jump | Space | A |
| Attack | left click, J | X |
| Run | Shift | LB |
| Roll | C | B |
| Orbit | mouse (locked), Q/E | right stick |
| Zoom | mouse wheel | — |

## Package

- Root export: `ARCHETYPE` (the browser manifest, with art urls), the
  prefabs, scenes, HUD pieces and the archetype's own components
  (`GoalChest`, `HeartsHud`, `ControlsHint`, `HitShake`).
- `./manifest`: the Node-safe manifest the MCP server and the CLI read.
- `assets/`: the glbs, within 3 MB; [`assets/ATTRIBUTION.md`](./assets/ATTRIBUTION.md)
  credits each file and gives the exact trim commands.

Published in lockstep with `@waica/engine`, `@waica/behaviors` and the other
archetypes.
