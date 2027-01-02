# `@waica/engine`

Waica's public engine core, 2D and 3D: entities and components, the fixed-step game loop, scene and prefab loading, state machines, input, audio, collisions, sprites, particles and 2D lighting, 3D models, animation, lights, shadows and Rapier physics, camera, stats, UI, saves and the host platform.

```ts
import { Component, Game, loadScene } from '@waica/engine'
```

## Migrating to 0.24.0: WebGPURenderer and `game.ready()`

A `Game` draws through three's `WebGPURenderer` (ADR 0025): WebGPU when the browser offers it, otherwise the renderer's own WebGL2 fallback. The browser decides — there is no option to force either one — and `game.backend` reports which one it got (`'webgpu'` or `'webgl2'`; `null` until the renderer is ready).

- **Await `game.ready()` before the first frame.** `new Game(...)` stays synchronous, but the renderer initializes asynchronously. Frames before it finishes still simulate (steps, `onUpdate`) but draw nothing, so a host waits for it before `game.start()`:

  ```ts
  const game = new Game({ canvas })
  loadScene(game, scene, registry)
  await game.assets.ready()
  await game.ready()
  game.start()
  ```

  Every call returns the same promise. It rejects with an error naming both `webgpu` and `webgl2` when neither initializes; nothing is ever drawn then. A `Game` disposed while `ready()` is pending never starts, and its renderer is released once initialization settles.
- **`THREE` is the `three/webgpu` build.** `import { THREE } from '@waica/engine'` now re-exports `three/webgpu`, the same copy of three the engine draws with: `THREE.WebGPURenderer` exists and `THREE.WebGLRenderer` does not. Custom GLSL does not render under `WebGPURenderer` — `ShaderMaterial`, `RawShaderMaterial` and `material.onBeforeCompile` are not supported there — so write custom shading as node materials with TSL (`three/tsl`). Built-in materials such as `MeshBasicMaterial` keep working unchanged.
- **Tests under happy-dom.** happy-dom has no GPU: a project test that builds a `Game` replaces `WebGPURenderer` from `three/webgpu` with a fake (it previously replaced `WebGLRenderer` from `three`), whose `init()` resolves.
- **Run Sessions.** A Run Session waits for the Render Backend before it reports ready, steps or screenshots, and its snapshots carry `backend`. A renderer that cannot initialize ends `start_project` with a runtime error that names the failure.

## Migrating to 0.41.0: bodies and sound

Games upgrade with no change: each of the three does nothing until the game asks for it.

**Check these in an existing 3D project:**

- **Tests that compare a whole `Collider`**, in the Runtime Snapshot or from its defaults: it gains `passesThrough: []` and `enabled: true`.
- **TypeScript that stands in for a `Collider`** with an object literal, or a subclass of it with an `enabled` of its own: the class has a private field and an `enabled` accessor now.

**These can go, if the game has them:**

- **Volumes worked out by hand from the distance to the player**, because the camera is far away: choose [the listener and the distances](#new-in-0410-choose-how-far-a-sound-is-heard-and-from-where) and play with `at`.
- **A character with no body, moved with casts of its own** so that it does not get in people's way: give it a `Collider` and a `RigidBody`, and name the people in [`passesThrough`](#new-in-0410-characters-that-go-through-each-other). Walls stop it without code.
- **`game.physics.detach` and `attach` around a death**, or components removed and made again: [`enabled`](#new-in-0410-turn-the-body-of-an-entity-off-and-on-again). Nothing else builds the body again meanwhile.

## New in 0.41.0: choose how far a sound is heard, and from where

A sound played with `at` was full within 3 units of the camera and silent from 16 on, and nothing changed that: with the camera far from its characters, a game heard nothing. The two distances and who hears are now the game's to choose (issue #570, ADR 0096). Take a game seen from above, through a narrow lens, with the camera 50 units away:

```ts
// Heard from the player, not from the camera. Choose it in each scene, as the player appears.
game.audio.listener = player

// A step takes the game's distances: 3 and 16, unless game.audio.distances says otherwise.
game.audio.play('src/art/step.ogg', { at: orc })

// A shout is heard farther than a step.
game.audio.play('src/art/shout.ogg', { at: orc, maxDistance: 60 })
```

With the orc 30 units from the player, the step is silent and the shout is at about 53%.

- **For the whole game:** `game.audio.distances = { referenceDistance: 5, maxDistance: 30 }`, full volume up to the first and silence from the second, in a straight line between them. Both are assigned together. It holds across scenes, and a change reaches the sounds already playing on the next frame.
- **For one sound:** `referenceDistance` and `maxDistance` in the options of `play` win over the game's; the one left out comes from the game.
- **From where:** `game.audio.listener` takes an Entity; `null`, the start, is the camera. With the camera far away every sound is about as far from it, so distances alone cannot tell a near one from a far one. Only the distance is measured from the entity: the pan goes on following where the source is on screen. Once the entity is destroyed, as a scene change does to every one, it is heard from the camera again and `game.audio.listener` reads `null`.
- **Values that make no sense** (negative or not finite, `maxDistance` below `referenceDistance`, a listener that is not an Entity) warn once and are not used: the game keeps what it had, and a sound takes the game's distances. Equal distances are valid and cut the sound off sharply.
- It works in 2D and in 3D scenes alike. A game that chooses nothing sounds as before.

## New in 0.41.0: characters that go through each other

A 3D `Collider` can name, in `passesThrough`, the layers a solid body goes through: it does not block their bodies and they do not block it (issue #569, ADR 0097). Against everything else, such as walls, floors and the other characters, it stops as before. A dog that follows its owner through a group of people:

```json
[
  {
    "name": "Dog",
    "position": [0, 0.35, 0],
    "components": [
      { "type": "Collider", "props": { "shape": "capsule", "radius": 0.25, "height": 0.6, "layer": "dog", "passesThrough": ["people"], "collidesWith": ["people"] } },
      { "type": "RigidBody", "props": { "type": "kinematic" } }
    ]
  },
  {
    "name": "Owner",
    "position": [2, 0.92, 0],
    "components": [
      { "type": "Collider", "props": { "shape": "capsule", "radius": 0.35, "height": 1.8, "layer": "people" } },
      { "type": "RigidBody", "props": { "type": "kinematic" } }
    ]
  }
]
```

- **One of the two is enough.** The dog names `people`, and the people say nothing. The values are those of `collidesWith`, `'*'` included, and without the field nothing changes.
- **Give the characters a layer of their own.** `default` is the layer of everything that names no other, walls and floors included: naming it in `passesThrough` goes through them, and so does `'*'`.
- **Everything that stops or pushes.** The walk, the slide, the ground and the step up of a character, what gets it out of a wall, a `MovingPlatform` (which neither carries nor pushes what goes through it) and the contacts of dynamic bodies. A `Chaser` or a `Patrol` with [`avoidMovers`](../behaviors/README.md#avoiding-other-movers) does not lean aside or wait for one it goes through. One that stands on a body it goes through falls. The capsules of a [ragdoll](#ragdolls-in-3d) keep the character's `layer` and `passesThrough`, and never go through each other.
- **Going through is not going unnoticed.** While the two overlap, `onCollide(other)` fires every step on each side whose `collidesWith` names the other's `layer`. A solid with the default mask (`['*']`) is told nothing, as always: the dog above declares `collidesWith` to hear the people. A blow still lands. There is no `onBodyContact`, since there is no contact.
- **Live.** A game may change `passesThrough` and `layer` while it runs; it holds from the next step, and the dynamic bodies wake.
- **Sensors.** `passesThrough` does nothing on a sensor, which blocks nobody.
- **What stays as it is.** `collidesWith` keeps its meaning: it says who is told by `onCollide`, not who blocks whom. The [queries](#3d-scenes) of `game.query` and the route of a `Chaser` or a `Patrol` do not change either: one that goes through fixed bodies of a layer may still walk around them, or find no way, though it could cross.

## New in 0.41.0: turn the body of an entity off and on again

A 3D `Collider` has `enabled`, `true` by default (issue #573). Set to `false`, the entity has no body: it stops nobody, nothing stops it, and no ray, cast, contact, sensor or blow finds it. The entity goes on, drawn, animated and updated, and keeps its components and what they say. Set back to `true`, the body is there again, where the entity is now.

An enemy falls and its clip leaves it on the ground. With its capsule off, the others walk over it; when the game starts again, the same enemy gets up:

```ts
import { Animator, Collider, type Entity } from '@waica/engine'

function fall(enemy: Entity): void {
  enemy.get(Animator)?.play('Death_A')
  const collider = enemy.get(Collider)
  if (collider) collider.enabled = false
}

function getUp(enemy: Entity): void {
  enemy.get(Animator)?.play('Idle')
  const collider = enemy.get(Collider)
  if (collider) collider.enabled = true
}
```

The field is also in the scene's JSON (`{ "type": "Collider", "props": { "enabled": false } }`), in the editor's inspector and in `validate_project`. No component of the engine turns it off by itself, on a death or otherwise.

- **Off until the game turns it on.** A `Model` whose file arrives or changes, a component that gets ready, a platform and `game.physics.attach` build nothing meanwhile. `game.physics.detach` and `attach` work as before on a body that is on.
- **Those that touched it** are told of it no more. There is no notice of its leaving, as there is none for `detach`. Turned off inside `onCollide` or `onBodyContact`, it is left out of what that step still had to tell. A dynamic body that rested on it falls.
- **Where it comes back.** At the entity's position and rotation, with what its `Collider` and `RigidBody` say. Over another body, it does what a body created there does. A hinge or a ball joint keeps the anchor and the zero angle it first had: one moved while off swings from its old place. What hangs from a support that is off waits with no physics until the support is back.
- **A dynamic body comes back at rest**, without its `RigidBody.velocity`, the first time too: to throw it, set `linearVelocity` or call `applyImpulse`. Once a step has had it, building it again (`detach` and `attach`, adding a `RigidBody`) uses `velocity` as ever. A kinematic one takes up its `desiredVelocity`.
- **What moves through the body does not move it.** A `CharacterMotor`, a `Chaser` and a `Patrol` go on updating and may turn, but they do not advance, and `grounded` is `false`. A `MovingPlatform` stays still, carries nobody and goes on from there. Nobody touches or opens a `Door`.
- **Root motion moves the entity itself**, through walls, and turns it, as on an entity with no body.
- **Ragdolls.** One that is falling is left alone and stands up with no body. `goLimp()` on a body that is off returns `false`: call it before turning the body off.
- **Saves** do not keep `enabled`. A load gives what the scene says, and the game turns it off again if its enemy is down. Nor does a Save taken while a joint is off keep where it was: a hinge that is off, or whose support is off, is saved at its zero angle, and a ball joint that is off is not saved, so a load leaves it where the scene puts it. To keep an open door's angle, save while it and its support are on.

## Migrating to 0.40.0: 3D scenes

Most 3D games upgrade with no change: what is new in the `Animator` does nothing until the game asks for it.

**Check these in an existing 3D game:**

- **A piece of a character's clone that the game takes out of it**, such as the sword of its glb dropped with `scene.attach(sword)` and moved in `onUpdate`. With `GameOptions.interpolate` it is no longer drawn between two steps once it leaves the clone. An Entity of its own is: spawn one for what falls.
- **A node hung from a character later, moved in `onUpdate` and also smoothed by hand** in `onFrame`: take the hand-made part out. See [what changed](#new-in-0400-what-a-game-hangs-from-a-character-later-is-drawn-smoothly-too).
- **A `rootMotion` clip on a layer of a rig that is not upright**, such as an armature exported with Z up: it kept traveling, and now it holds still.
- **TypeScript that reads `boneMap`** from an entry of `animationFiles`: `MappedAnimationFile.boneMap` is optional now, because an entry can have an `as` alone.

**These can go, if the game has them:**

- **Files rewritten only to give each clip a name of its own:** [name it in `animationFiles`](#new-in-0400-name-the-clip-of-an-animation-file) with `as`.
- **Code that writes the time of an action of the mixer:** [`setClipTime`](#choose-the-second-that-a-clip-shows).
- **Clips edited to take their travel out:** [`inPlace`](#play-a-clip-that-travels-in-place).
- **Code that turns a bone after the `Animator` and undoes it before the next step:** [`setBoneTurn`](#new-in-0400-turn-a-bone-over-the-clip).

## New in 0.40.0: name the clip of an animation file

Libraries export every file with the same clip name, such as `mixamo.com`: with a walk and a run that share it, the first file wins and the other cannot be played. An entry of `Animator.animationFiles` can now give the clip of its file a name of its own, with no need to open the file (issue #558, ADR 0092):

```json
"animationFiles": [
  { "file": "src/art/trot.glb", "as": "trot" },
  { "file": "src/art/gallop.glb", "as": "gallop" }
]
```

`play('trot')`, `initialClip`, `clips`, `blends`, `layers` and the states of a `StateMachine` use that name, and the name inside the file no longer counts for that entry. It works with a `boneMap` in the same entry, and with root motion and root turn. Two characters can name the clip of one file differently. `validate_project` and the editor know the clip by the new name; `as` is written in the JSON, and the editor keeps it when it edits the list.

- **`as` is for a file with exactly one clip.** In a file with several it is not applied: the clips keep their names, the engine warns once and `validate_project` reports `animation-clip-name-ignored`. An `as` that is an empty text or not text is ignored, and reported as `invalid-animation-file`. A name that is taken follows the usual rule: the Model's clip, else the first file's.
- **In TypeScript**, `boneMap` is now optional in `MappedAnimationFile`, which also holds `as`: code that reads `entry.boneMap` allows for its absence.
- **New export**: `animationClipNames(names, as)`, the names the clips of a file play under, which the engine, the validation and the editor share.

### Choose the second that a clip shows

A game can now say at which second the clip of an `Animator` is (issue #562, ADR 0094), from code alone:

- **`setClipTime(second)`** holds the clip that plays at `second`, until the game gives another one or plays it again. **`setClipTime(null)`** gives it back to its own advance, from where it is.
- **`play(name, { at })`** starts a clip at the second `at`, with its fade, and it advances by itself. It places a clip that starts, or that started and took no step yet (so it works in the `onEnter` of a state); it never makes a sounding one jump. A finished one-shot is the exception: `play` starts it over, at 0 or at `at`.
- **`clipDuration(name)`** is how many seconds a clip lasts, or `undefined` for a blend, an unknown name and while the clips are pending.

An axe that goes up slowly, in 0.6 s, and comes down in 0.1 s, with one clip that raises it in its first half and drops it in its second:

```ts
defineStates('lumberjack', {
  chop: {
    onUpdate: ({ entity, fsm }) => {
      const animator = entity.get(Animator)
      const length = animator?.clipDuration('chop')
      if (!animator || length === undefined) return
      const up = Math.min(fsm.elapsed / 0.6, 1)
      const down = Math.min(Math.max((fsm.elapsed - 0.6) / 0.1, 0), 1)
      animator.setClipTime((up + down) * (length / 2))
      if (down === 1) fsm.goto('idle')
    },
  },
})
```

From walk to run without losing the step: the run starts at the same part of its cycle.

```ts
let stride = 0 // one character; keep it per entity for more
defineStates('runner', {
  walk: { onExit: ({ entity }) => { stride = entity.get(Animator)?.clipProgress ?? 0 } },
  run: {
    onEnter: ({ entity }) => {
      const animator = entity.get(Animator)
      animator?.play('run', { at: stride * (animator.clipDuration('run') ?? 0) })
    },
  },
})
```

A walk whose feet follow the real distance that the body went, so they do not slide when something slows it down:

```ts
/** How far one cycle of this walk goes. */
const CYCLE_DISTANCE = 1.6
/** Each walker's second and where it was a step ago: the states of a role serve all its entities. */
const walks = new WeakMap<Entity, { second: number; x: number; z: number }>()
defineStates('walker', {
  walk: {
    onEnter: ({ entity }) => { walks.set(entity, { second: 0, x: entity.position.x, z: entity.position.z }) },
    onUpdate: ({ entity }) => {
      const animator = entity.get(Animator)
      const length = animator?.clipDuration('walk')
      const walked = walks.get(entity)
      if (!animator || length === undefined || !walked) return
      const { x, z } = entity.position
      walked.second = (walked.second + (Math.hypot(x - walked.x, z - walked.z) / CYCLE_DISTANCE) * length) % length
      walked.x = x
      walked.z = z
      animator.setClipTime(walked.second)
    },
  },
})
```

What to know:

- **The same step.** A second shows in the next update of the `Animator`: in that same step from the hooks that run during the update of the `StateMachine`, which goes first, and in the next one when given after the `Animator` updated, as from `onCollide`.
- **A held clip** is faded, layered and interpolated as any other, and never finishes: no `clip:end` and no `clipFinished` until it advances by itself. `inspect_runtime` shows it with `playing: false`.
- **Root motion and root turn** travel what the root does between the second shown and the new one, forward or back; placing a clip as it starts moves nothing. A loop wrapped by hand, as the walk above does, therefore goes back with root motion: use these on a clip without it. A turn of more than half a turn in one step goes the short way round.
- **`setClipTime` moves the last clip asked for.** A held one that another replaces stays still while it fades out: let go with `null` first for it to go on.
- **A second outside the clip** is brought to its start or its end. One that is not a finite number, a blend, or no clip at all warns once and changes nothing. While clips are pending, what was asked last is applied once they are there.

### Play a clip that travels in place

Many walking clips carry the body forward and bring it back at each loop, so a game that moves the entity by itself, with a controller or a `Chaser`, sees the mesh run ahead of its body and jump back. Mark such a clip `inPlace` (issue #564), or check **in place** in the editor:

```json
"clips": { "walk": { "inPlace": true } }
```

Its root bone holds still on x and z, and nobody gets that travel. Its height stays in the pose, so a step still goes up and down.

- **`inPlace` or `rootMotion`.** Use `inPlace` when the game decides how the entity moves, and `rootMotion` when the clip does. With `rootMotion: true` on the same clip, `inPlace` is ignored: the engine warns once and `validate_project` reports `in-place-ignored`. `rootTurn` is independent and works with either.
- **The same root as `rootMotion`**: `rootBone`, a bone map, blends and fades. The root is held at its rest x and z, so a clip that starts away from there loses that offset, and its sway around the line that it walks goes too.
- **On a layer**, as with `rootMotion`, the joint held is the top of the first skeleton, whatever `rootBone` says, at the x and z of the clip's first key.
- **It is read when the clips are built**, like `rootMotion`. A clip with no position track on the root, or a file without a skeleton, plays as it is, with one warning; `validate_project` reports `in-place-without-root-track`, `in-place-without-skeleton` and, for a value that is not `true` or `false`, `invalid-in-place`.
- **Fixed: a layer on a rig turned above its root.** Under a parent that is not upright, such as an armature exported with Z up, a `rootMotion` clip on a layer held its height and kept traveling. It now holds x and z as the entity sees them and keeps its height. An upright rig plays as before.

## New in 0.40.0: what a game hangs from a character later is drawn smoothly too

With `GameOptions.interpolate`, what is added under the clone of an animated `Model` after the character was first drawn, such as the string that a component hangs from a hand when a bow comes out, is now drawn between its two poses like the rest of the skeleton, from its first whole step there (issue #559). Before, it moved once per step while the hand that held it moved at the rate of the screen. There is nothing new to call and nothing to migrate, and a game without the option runs as before.

- **In the step in which it is added** it is drawn where it stands. So is a node moved to another parent, and one that is taken out is left alone.
- **A node added later that jumps to another place within a step** is now drawn going from one place to the other during that step. Taking it out and hanging it from another parent in that step avoids it.
- **Beside the clone**, as in `entity.node`, a node still moves once per step within its entity: hang it from a bone, or from another node of the Model.
- **If the game already smooths such a node by hand** in `onFrame` and also moves it in `onUpdate`, take the hand-made part out: the two together can make it shake.

## New in 0.40.0: turn a bone over the clip

A game can now turn a bone over what the clips do: a head that looks at who comes near, an arm that lifts a shield, a chest that leans to aim a bow up (issue #566, ADR 0095). `animator.setBoneTurn(bone, [x, y, z])` gives the turn, and `null` takes it out, which leaves the bone exactly as the clips leave it. It is from code alone: no scene field and no editor control.

- **`bone`** is its original glTF name, as in `rootBone`.
- **The angles are radians**, in XYZ order, as the `rotation` of an entity in code (a scene's JSON uses degrees).
- **The axes are the character's**: those of the entity that has the `Animator` and the `Model`, however the skeleton was made. With a model that faces +z, a positive `y` looks to its left and a positive `x` looks down.

A head that looks at the player:

```ts
class LooksAtPlayer extends Component {
  static override componentName = 'LooksAtPlayer'
  /** How far the head is turned, in radians: it goes there little by little. */
  private yaw = 0

  override onUpdate(dt: number): void {
    const player = this.game.find('Player')
    const animator = this.entity.get(Animator)
    if (!player || !animator) return
    // Where the player is as the character sees it: +z is ahead, +x to its left.
    this.entity.node.updateWorldMatrix(true, false)
    const { x, z } = this.entity.node.worldToLocal(player.position.clone())
    const angle = Math.atan2(x, z)
    const isSeen = Math.hypot(x, z) < 6 && Math.abs(angle) < 1.4
    this.yaw += ((isSeen ? angle : 0) - this.yaw) * Math.min(dt * 8, 1)
    animator.setBoneTurn('Head', [0, this.yaw, 0])
  }
}
```

What to know:

- **Once in each step, over what the clips left**, whether or not they moved the bone, so it never adds up: over a held clip, a finished one, a bone with no track and while animation files load. It holds until the next call for that bone, through fades, other clips, layers and a rebuilt `Model`.
- **When it shows.** In the next update of the `Animator`: in that same step when given before it, as from the hooks of the states of a `StateMachine`, and in the next one when given after it.
- **It is the pose of the step**: what hangs from the bone, `inspect_runtime`, the shadows and `interpolate` see it. One exception: while the animation files load for the first time, `inspect_runtime` and `interpolate` do not follow the skeleton yet.
- **Several bones of one chain**, such as the neck and the head, turn from the parent to the child, whatever the order of the calls, and their turns add: 0.3 on each leaves the head at 0.6.
- **A ragdoll** is left alone: what is given while it falls holds once it is back.
- **A bone the Model does not have**, or a value that is not three finite numbers, warns once and changes nothing.
- **Turning a bone by hand** in a component with `updateAfter: ['Animator']` goes on as before. On a bone that also has a `setBoneTurn`, what is done by hand lasts that step.
- **Not here:** inverse kinematics, limits of a joint, looking at a point and smoothing over time are the game's to work out, as the example above does.

## Migrating to 0.39.0: 3D scenes

Still shadow maps come with the upgrade, and most games change nothing for them. `loadSceneCompiled` and `createReflection3d` do nothing until the game calls them.

**Check these in an existing 3D game:**

- **Code that sets `shadow.needsUpdate`** to have a whole map drawn again: it no longer does that. See [what to do instead](#new-in-0390-shadow-maps-draw-again-only-what-moved).
- **Code that reads or sets `shadow.shadowNode`** of the light of a `Sun`, `PointLight` or `SpotLight`: the engine sets it on those that cast.
- **Node materials of the game's own that move no vertex.** They keep working as before, and are drawn in the maps in every frame. Mark them with `material.userData.waicaStillShadow = true` to save that.
- **Tests or budgets that count draw calls or triangles:** a scene with shadows over things that stand still makes far fewer. The indoor room of the benchmarks goes from 658 to 160 draw calls a frame.
- **A scene change that freezes** behind a fade: call `loadSceneCompiled` in the place of `loadSceneByName`, and fade in when it resolves.
- **A reflection made with three's `reflector()`:** `createReflection3d` shows only what the game chooses, which costs less, and `loadSceneCompiled` compiles it.

## New in 0.39.0: a flat surface that reflects what the game chooses

`createReflection3d(game, surface, entities?)` gives a material of the game's the reflection of a flat surface, a mirror or a puddle, and shows in it only the entities that the game chooses, so that it costs little (issue #553, ADR 0091); see **Reflections** in [3D scenes](#3d-scenes). `loadSceneCompiled` compiles it too. A game that does not call it draws as before. **New exports**: `createReflection3d` and the type `Reflection3d`.

## New in 0.39.0: compile a 3D scene before showing it

The first frame that draws a 3D scene compiles its shaders, and the page waits for the driver: going to a scene that was never drawn can freeze it for seconds, fade and audio included. `game.loadSceneCompiled(name)` changes the scene as `loadSceneByName` does and shows it only once it is compiled. Nothing changes for a game that does not call it.

A way out of a scene: fade out, change, wait, fade in. It goes on an entity with a sensor `Collider`, `{ "sensor": true, "collidesWith": ["player"] }`, that the player walks into, its own `Collider` on the `player` layer (see **Contacts and sensors** in [3D scenes](#3d-scenes)).

```ts
class StreetExit extends Component {
  static override componentName = 'StreetExit'
  private isUsed = false

  override onCollide(): void {
    // A sensor is told on every step of the overlap.
    if (this.isUsed) return
    this.isUsed = true
    this.goOutside(this.game).catch((error: unknown) => console.error(error))
  }

  private async goOutside(game: Game): Promise<void> {
    if (!(await game.cameraEffects.fade({ to: 'black', seconds: 0.4 }).done)) return
    try {
      await game.loadSceneCompiled('street')
    } finally {
      // Whatever ended the wait: this scene showed, another one won, the name is unknown or the load threw.
      game.cameraEffects.fade({ to: 'clear', seconds: 0.4 })
    }
  }
}
```

The exit goes with its scene, so keep the `game` as above rather than reading `this.game` after the change. The first scene of a game can use it too, before `start()` or after:

```ts
game.registerSceneCatalog({ scenes, registry })
await game.loadSceneCompiled('town')
game.start()
```

- **The change is the one of today.** The old scene goes, the new one loads once and its components start once, at once or, when asked during a frame, at the next one. `'sceneLoaded'` is emitted then, before the scene shows; the promise is what says it can be drawn.
- **While it waits** the scene is neither drawn nor simulated: no component update, physics, `game.time`, `onUpdate` or `onFrame` (the `onFrame` hooks run once, as the frame to compile is prepared). The canvas keeps its last picture, and the UI, Anchored Pieces, the Camera Effects and the audio go on.
- **No input of the wait reaches the scene.** Clicks and taps, keys that went down and up, the wheel, the drag of a finger and what the gamepad did are dropped. What is still held when the scene shows counts as held and not as just pressed, and a finger put down during the wait gives no click as it lifts.
- **What is compiled** is everything visible in `game.scene` once `game.assets.ready()` resolved, in view or not: what the components did as they started, such as putting a material or spawning a prefab, and what the game added by hand. The shadow maps are drawn one at a time, and the ambient occlusion and the bloom once, aside from the canvas. [Reflections](#3d-scenes) come last, each compiled and then drawn, but only with their surface in view at that moment: one whose surface is out of view compiles as it is first drawn.
- **The physics** of a scene whose `Collider`s take their shapes from files is built again before its first step, in the order of its entities (ADR 0070). The wait does it, once the files arrived.
- **It always ends.** True once the scene can be drawn, false when it was not loaded (an unknown name, another change queued first) or something else came first. A compile that fails warns once and shows the scene as `loadSceneByName` would. It rejects only with what the load itself throws.
- **A 2D scene** is ready at once, so a game can use the same call for all its scenes.
- **What is left.** Measured in three runs on an RTX 5070 Ti, Chrome, WebGL2, 1920×1080, in a night exterior with a large level, shadows, ambient occlusion, bloom and a reflection. With `loadSceneCompiled` the wait takes 1.9 s and its longest block is 0.23 to 0.25 s, and the first visible frame blocks 0.07 s.
- **Outside what this compiles:** what is added later, such as the meshes a game adds in its first step.
- **Known limits.** What is hidden, or added after the assets are ready, compiles when it is first drawn. A Shake or Flash that the new scene starts in `onReady` spends its time during the wait. Resizing the canvas during the wait may leave it empty until the scene shows. There is no time limit: a file that never answers holds the wait until the browser gives up or the scene changes. In a Run Session, a `step` during the wait counts as a frame though only the Camera Effects move.

## New in 0.39.0: shadow maps draw again only what moved

A 3D light keeps in its shadow map what stands still, and a frame draws into it only what moves: a torch in a room draws the walls once and the character who walks by in each frame (issue #549, ADR 0090). And a map is drawn once in a frame, however many cameras draw the scene in it. There is nothing to turn on, and the picture is the same.

- **What the engine cannot tell is still counts as moving** and is drawn in every frame, as before: a mesh with a skeleton or morph targets, a `BatchedMesh`, a mesh with an `onBeforeShadow` of its own, lines and points, a material with a texture that the GPU draws, and a material with any node, the wind's included. A node material of the game's that moves no vertex can be marked: `material.userData.waicaStillShadow = true`. The mark does not hold for the wind.
- **What stops counts as still after 8 frames** without a change. It is drawn in each of them, so its shadow is right.
- **The Sun follows the camera.** While the camera moves its map, that map is drawn whole.
- **A render of the game's own from `onFrame`**, as a reflection of its own may be, or from anywhere else outside the engine's draw, draws every map it reads whole, and the frame draws it again: things can move between the two. A render inside the engine's draw, as three's `reflector` does, repeats no map.
- **What the mark redraws.** A mesh with a marked material stands still like any other: its maps are drawn again when its place, its geometry, its instances, a property of the material or the version of one of its textures changes. What only a node reads, such as a uniform or the time, changes none of those.
- **`shadow.needsUpdate` no longer forces a whole map.** A map is drawn again for what the engine sees change. For a change that it cannot see, as of a uniform that a marked material reads, set `needsUpdate` on an attribute of that geometry.
- **The engine sets `shadow.shadowNode`** on the lights of its `Sun`, `PointLight` and `SpotLight` that cast. A node that the game gave the `Sun` before stays, and three draws its maps whole.
- **Memory:** at most one map more for each shadow map, of its size, and only for a light with both something still and something that moves. With `maxLights`, as many as the shared maps.
- **Not seen:** the planes of a three `ClippingGroup` that move. Give the mesh an `onBeforeShadow` to count it as moving.

## Migrating to 0.38.0: touch controls in third person

New third-person projects have an on-screen movement stick and buttons for jump, attack and roll. Drag the free area of the game view to turn the Orbit Camera, even while holding the stick. The drag uses the camera's existing `sensitivity` and `invertY`; it needs no separate look binding.

To enable this in an existing project, append the following codes to the corresponding arrays under `bindings` in `src/controls.json`. Keep the existing keyboard, mouse and gamepad bindings. Only add buttons for Actions your project uses.

| Action | Code to add |
| --- | --- |
| `up` | `Touch:StickUp` |
| `down` | `Touch:StickDown` |
| `left` | `Touch:StickLeft` |
| `right` | `Touch:StickRight` |
| `jump` | `Touch:A` |
| `attack` | `Touch:X` |
| `dodge` (roll) | `Touch:B` |

Use the proposed button codes only if they are free: binding the same code to two Actions triggers both. For a conflict, give the new button an unused `data-touch` name and bind `Touch:<name>` instead. If you have a custom `src/ui/touch-controls.html`, keep its design and add or mark up just the missing parts: `data-touch="stick"` with a child `data-touch="knob"`, and `data-touch="A"`, `data-touch="X"` and `data-touch="B"` (or your chosen names) on the corresponding buttons. Give these controls `pointer-events: auto` and `touch-action: none` as in [Touch controls](#touch-controls). Leave the free area unmarked. No UI file is needed for the default piece.

Play in the editor and web exports use the same controls. An Action left out of `src/controls.json` still takes the archetype's bindings in Play, as before, and those now carry its touch button: for a game without a roll button, keep `dodge` in the file without `Touch:B`. In both 2D and 3D, `'auto'` now tracks the last input device rather than keeping the controls up after the first touch.

## New in 0.38.0: 3D navigation on stacked floors

Set `multiFloor: true` on a 3D `Chaser` or `Patrol` to walk between floors joined
by stairs or a ramp. With `multiFloor` on, `dropHeight` allows stepping off a
ledge, and `jumpHeight` plus `jumpDistance` allow jumping a gap or up a step.
The mover samples up to four walkable floors per cell, lowest first, from separate
fixed collider shapes. Both ends of a drop or jump must be fixed, and a walking
route wins when it is equally short. All options are off by default and existing
scenes need no changes. See [3D navigation](../behaviors/README.md#3d-navigation)
for limits, project-owned movers and the feet-height convention.

## New in 0.38.0: depth of field in 3D scenes

Set `render.post.depthOfField` to `{}` to keep the camera’s aim in focus. Or set a
fixed distance in world units, for example `"depthOfField": { "focusDistance": 8,
"maxRadius": 6 }`. `focusDistance` must be finite and greater than zero; omit it to
follow the camera’s aim, including when a wall pushes an orbiting camera closer.
`maxRadius` is in internal pixels (0–12, default 6). The blur grows on both sides
of the focus plane up to this limit. Zero keeps the configuration but draws no blur.
Scenes without the option draw as before. No migration is required.

Change it during play with `game.post.depthOfField = { focusDistance: 8 }` or
`game.post.depthOfField = { maxRadius: 3 }`; a partial assignment keeps the other
setting. Set `focusDistance: null` to follow the aim again, or assign `null` to
`game.post.depthOfField` to turn it off. `validate_project` checks the scene fields
and `inspect_runtime` reports the resolved settings while configured. In the editor,
**Depth of field** is under the 3D scene’s Post Effects. In Edit mode, follow focus
uses the viewport camera’s aim as a preview without changing the scene camera.

Depth of field uses the composited frame (including fog, ambient occlusion and the sky)
on WebGPU and WebGL2, before bloom and exposure. A transparent surface that does not
write depth takes the blur of what is behind it; make its material write depth if it
must stay sharp. The effect uses single-sample rendering where multisampled depth cannot
be resolved, including WebGPU; in-focus geometry edges can lose MSAA there.

The filter uses two full-resolution passes and checks up to `maxRadius` in each direction
so a blurred foreground object can soften over a sharp background. That softening
spreads along the two axes and not into the corners between them: a thin blurred
detail in front of something in focus (the tip of a leaf, the end of a wire) reads as a
short horizontal streak, and the halo of a large blurred object has a small notch at
its convex corners. It does not redraw
the scene, and uses three frame-sized targets when the scene would otherwise draw straight
to the canvas. See the [integrated GPU benchmark procedure](../bench/README.md#depth-of-field-issue-507);
on an integrated AMD GPU at 1920×1080 it took 4 to 9 ms more per frame, a quarter to a half
of a 60 fps frame: on such a GPU, keep it for a cut-scene or a smaller canvas.

## Migrating to 0.38.0: root motion

The base now holds the root-motion joint at its rest X/Z, not the first key's X/Z. Clips that already start there need no changes. To keep a deliberate visual offset, key it on a visual-only node that wraps the mesh and armature in the glTF, **only in the affected clip**. For example, if the joint is at X = 0.1 at rest and X = 0.4 at the first key, add +0.3 X in that clip to the visual node (convert to its local axes if needed). Leave the node at its rest offset in other clips so the compensation fades in and out with the affected clip. Do not change the joint's travel curve or the capsule.

For a clip that uses `boneMap`, first bake the retargeted animation onto the destination rig, then add the visual offset track. Play that baked clip from the Model or as a matching `animationFiles` entry without a `boneMap`. The conversion itself only transfers bone motion, so it would discard a visual offset track added to the source clip.

Choose the joint that carries the planar travel. If the selected joint is the hips named by a `boneMap`, the Animator also knows where conversion put that travel: it extracts it from the top joint and anchors both joints on X/Z. The same `rootBone` can therefore read the hips directly in the Model's own clips and follow their converted travel in mapped clips. Other clips that split travel across several nodes still need that travel baked onto one joint.

Planar travel is now read in the entity's axes. Upright rigs that do not opt into turning clips keep their existing travel. A tilted armature (for example, one exported with a 90° turn above its root) now travels along the Model's ground plane and keeps its vertical motion in the pose. Remove any asset or script correction that compensated for the old direction.

`inspect_runtime` adds `rootTurnRadians`, a signed number that is `0` when the last step asked for no turn. Update tests that compare a whole Animator state. No clip turns its entity unless it opts into [`rootTurn`](#turning-clips).

## Migrating to 0.38.0: everything else in 3D

Everything below is off until a scene asks for it, and a scene that asks for none of it needs no change, except where this list says so.

**Check these in an existing game:**

- **Movers and moving platforms.** A 3D `Chaser` or `Patrol` no longer plans its Route over a `MovingPlatform`: one that used a platform as a bridge needs fixed ground there. See [3D navigation](../behaviors/README.md#3d-navigation).
- **Many movers.** With more than two route followers, the engine resolves one Route search per Simulation Step, oldest first, so a mover in a crowd can start its new Route some steps later. Raise it with `navigation3d: { searches: 4 }` in the Game options (1 to 4).
- **Queries after a refresh.** World queries made between two steps see the bodies as they are, and a body destroyed after such a query no longer aborts the next step.
- **Tests that pin defaults.** `Model` gains `matte: false`; `Animator`, `rootBone: ''`; `Chaser` and `Patrol`, `multiFloor: false` and the optional `dropHeight`, `jumpHeight` and `jumpDistance`, plus `avoidMovers: false`; and `RigidBody`, its `hinge…` fields, which the ball joint uses too.

**New, by section:**

| What | Where |
| --- | --- |
| Lifts and shuttles that carry and push a character | [3D lifts and shuttles](../behaviors/README.md#3d-lifts-and-shuttles) |
| Hinged doors | [Hinged doors in 3D](#hinged-doors-in-3d) |
| Ropes and chains | [Ball joints and chains in 3D](#ball-joints-and-chains-in-3d) |
| A character that goes limp and gets up | [Ragdolls in 3D](#ragdolls-in-3d) |
| Clips that turn the character | [Turning clips](#turning-clips) |
| A ground with heights, and with several materials | [3D scenes](#3d-scenes) |
| A cheaper way to read shadows, `render.shadows.filter: 'fast'` | [3D shadows](#3d-shadows-and-migration) |
| Cheaper, matte surfaces | [Matte 3D Models](#matte-3d-models) |
| Movers that steer around each other, `avoidMovers` | [3D navigation](../behaviors/README.md#3d-navigation) |

**Saves.** A Save now keeps the angle of a hinge, and the pose and velocities of each ball link. A Save written by 0.37.0 still loads: a load only touches what the Save mentions, so doors and chains stay as the scene has them. Nothing of a ragdoll is saved.

## Migrating to 0.37.0: many local lights in a 3D scene

No migration or setting is needed (issue #491). On WebGL2 and WebGPU, the engine skips the
direct lighting work for a pixel outside a Point Light's reach or a Spot Light's reach or
cone. It starts at **10** eligible lights in three's draw list, including lights at zero
intensity, and keeps the native shader below that count. Lights that cast shadows, project a
texture or use a custom light node stay native. So do unrecognized backends and lighting
models other than the built-in physical and Phong models. The code for it is
small and comes with the engine, in a 2D game too: loading it apart would hold the first 3D frame.
The optimization adds no GPU feature requirement. Each eligible light still costs a short
test per pixel; this is not a clustered light list.

A light of unlimited range (`distance: 0`) counts towards the 10 and is never skipped, so ten of them
only add ten short tests per pixel: give a small light the reach it has. A Spot Light whose cone and
penumbra cosines coincide (including `penumbra: 0`) still skips pixels beyond its range,
but uses the native cone calculation for pixels within it. Range, cone, movement and
intensity use live uniforms and do not change the shader variant. Adding or removing lights,
or changing which cast shadows, can change the shader as before. The first draw at a new
list size, including crossing the cutoff at 10, can compile; already-drawn variants are
reused while the scene's programs are retained, including across equivalent scene restarts.

In the benchmark forest (11 torches, one of them with a shadow) at 1080p on an integrated AMD GPU, with this code a frame went from 60 to 36 ms on WebGPU and from 62 to 38 ms on WebGL2, measured side by side in the same run, with other work running on the host. About 300 of two million pixels differed by more than 1% between the two captures. Where the cutoff of 10 stops paying was not measured: it is checked when this stage of #432 closes.

## Migrating to 0.37.0: thousands of copies of a model

One entity can draw thousands of copies of a glb or of a basic shape, in one draw call for each material of the model (issue #482, ADR 0078). The new field `copies` of `Model` says where they are; see **Copies of a Model** in [3D scenes](#3d-scenes). A scene that does not use it draws exactly as before. What changes for every game:

- **`authoringDefaults`** of the `Model` gains `copies: ''`, so a test pinning its defaults adds it.
- **The Runtime Snapshot** of every `Model` gains `copies` and `copyCount`, which are `''` and null for one with none.
- **`validate_project`** reports copies it cannot read (`invalid-model-copies`) and copies of a file with a skeleton (`skinned-model-copies`).
- **New exports**: `readModelCopies(value)`, `writeModelCopies(copies)` and the types `ModelCopy`, `CopyPlace`, `ModelCopiesRead` and `ModelCopyCount`.

## Migrating to 0.37.0: lighter versions of a model far from the camera

A `Model` can draw a lighter file from some distance on, and stop being drawn from another (issue #487, ADR 0082), with its new fields `lighter` and `drawDistance`; see **Far from the camera** in [3D scenes](#3d-scenes) and [Lighter versions of a glb](#lighter-versions-of-a-glb). A scene that declares neither draws exactly as before. What changes for every game:

- **`authoringDefaults`** of the `Model` gains `lighter: []` and `drawDistance: 0`, so a test pinning its defaults adds them.
- **The Runtime Snapshot** of every `Model` gains `lighter`, `drawDistance` and `drawnVersion`, which is null for one that declares neither.
- **`validate_project`** reports the ones it cannot read (`invalid-model-versions`), the ones it does not draw because the `Model` is animated or the version has a skeleton (`animated-model-versions`) and the ones of a basic shape (`model-versions-ignored`), and checks their files as it checks `Model.src`.
- **New exports**: `readLighterVersions(value)`, `readDrawDistance(value)` and the types `LighterVersion`, `LighterVersionsRead`, `DrawDistanceRead`, `DrawnVersion` and `DrawnCopies`.

## Migrating to 0.37.0: wind, and materials from code, on a model

The wind can move a `Model`, all of it or only some of the materials of its file, with its new fields `wind`, `windSpeed` and `windMaterials`, and a game can draw it with a material of its own through `model.setMaterial(material, name?)` (issue #490, ADR 0083); see **Wind** and **Materials from code** in [3D scenes](#3d-scenes). A scene that uses neither draws exactly as before, and a material that a game puts on the meshes of such a `Model` by hand stays there. What changes for every game:

- **`authoringDefaults`** of the `Model` gains `wind: 0`, `windSpeed: 0.5` and `windMaterials: []`, so a test pinning its defaults adds them.
- **The Runtime Snapshot** of every `Model` gains the same three fields.
- **`validate_project`** reports the ones it cannot read (`invalid-model-wind`).
- **All the copies of a glb with tangents share the materials they are drawn with**, which are kept as long as the file. Before, each `Model` made its own whenever it was built. So a change made by hand to the material of the copies of one `Model` now shows in the copies of every `Model` of that file and stays through a restart, and a change made to the file's own material after its copies first drew does not reach them. To change one `Model` alone, use `setMaterial`.
- **A basic shape tints and frees the material that the `Model` made for it.** One that a game put on its mesh by hand stays there, as said above, and `color` no longer tints it, nor is it disposed with the `Model`: the game owns it.
- **New exports**: `readModelWind(fields)` and the types `ModelWind` and `ModelWindRead`.

## Migrating to 0.37.0: a sky in 3D scenes

A 3D scene can declare a sky with `render.lighting.sky` (issue #481, ADR 0077; see **Sky** in [3D scenes](#3d-scenes)), from an equirectangular image or from the six of a cube map. It is off by default, and a scene that does not declare it draws exactly as before.

- **`game.lighting.sky`** reads it and changes it live, also in a 3D scene that declares none.
- **The Runtime Snapshot** of every 3D scene gains `lighting.sky`, null without one, so a test pinning the whole `lighting` adds it.
- **`validate_project`** reports a sky with both pictures or none, a cube map that has not six images, a field out of range and a sky in a 2D scene as `invalid-scene-render`, and an image that does not exist as `missing-texture`.
- **New exports**: the types `SceneSky`, `EquirectangularSky`, `CubeMapSky`, `SkyInput` and `SceneSkyJson`.

## Migrating to 0.37.0: compressed glb files

A `Model` draws a glb whose shapes are compressed with Draco (`KHR_draco_mesh_compression`) or Meshopt (`EXT_meshopt_compression`), and whose textures are KTX2 (`KHR_texture_basisu`), which stay compressed in the memory of the GPU, with nothing to set up (issues #477 and #483, ADR 0076, ADR 0079). Whatever reads a glb takes it like any other: the `Animator`, a `Collider` of shape `mesh` or `hull`, the editor and `validate_project`. [Compressed glb files](#compressed-glb-files) says how to make one. What changes for a game that has made none, also one whose files already came compressed:

- **A glTF that requires an extension the engine does not support fails to load**, with a warning that names the file and the extension. Before, it could draw something wrong or incomplete. A file that only uses such an extension, without requiring it, is drawn as before.
- **`validate_project`** reports that file as the error `unsupported-model-extension`, wherever a component names it.
- **A glb that brings plain textures beside its KTX2 ones**, for programs that cannot read those, is drawn with the KTX2 ones and downloads their decoder. Before, it was drawn with the plain ones, which are now used only when the decoder does not arrive. Where it arrives and cannot run, on a site whose Content Security Policy forbids what it needs or in a test in Node, a file that loaded before may never finish loading, or arrive with no textures: allow what [Publishing and testing with compressed files](#publishing-and-testing-with-compressed-files) lists, or take the KTX2 textures out of the file. The same goes for KTX2 textures with a side that is not a multiple of 4, which WebGPU may not draw.
- **A build has about 2 MB more in files**, the decoders. No game downloads one until it loads a glb that needs it.
- **New export**: `unsupportedGltfExtensions(document)`, the extensions a glTF document requires and the engine does not support.

## Migrating to 0.37.0: fog in 3D scenes

A 3D scene can declare a fog with `render.lighting.fog` (issue #476, ADR 0075; see **Fog** in [3D scenes](#3d-scenes)). It is off by default, and a scene that does not declare it draws exactly as before, with the fog that a game puts on `scene.fog` by hand included.

- **`game.lighting.fog`** reads it and changes it live, also in a 3D scene that declares none.
- **The Runtime Snapshot** of every 3D scene gains `lighting.fog`, null without one, so a test pinning the whole `lighting` adds it.
- **`validate_project`** reports a fog out of range, or in a 2D scene, as `invalid-scene-render`.
- **New exports**: `FOG_DEFAULTS` and the types `SceneFog`, `LinearFog`, `ExponentialFog`, `FogKind`, `FogInput` and `SceneFogJson`.

## Migrating to 0.36.0: several collision shapes on one entity

A 3D `Collider` can have more than one shape, all in one body (issue #472, ADR 0072): a table that falls and rests on its legs, a wall in an L. A Collider of a single shape is written and simulates exactly as before. What is new:

- **`shapes`** lists the extra shapes, beside the Collider's own. Each is a `box`, a `sphere`, a `capsule` or a `cylinder` with its sizes, its `offset` and its `rotation` in degrees; a field left out is a new Collider's:

  ```json
  { "name": "Table", "components": [{ "type": "Collider", "props": {
    "size": [2, 0.2, 2], "offset": [0, 1, 0],
    "shapes": [
      { "size": [0.2, 0.9, 0.2], "offset": [-0.9, 0.45, -0.9] }, { "size": [0.2, 0.9, 0.2], "offset": [0.9, 0.45, -0.9] },
      { "size": [0.2, 0.9, 0.2], "offset": [-0.9, 0.45, 0.9] }, { "size": [0.2, 0.9, 0.2], "offset": [0.9, 0.45, 0.9] }
    ]
  } }, { "type": "RigidBody", "props": { "mass": 10 } }] }
  ```

- **They share** the Collider's `sensor`, `layer`, `collidesWith`, `friction` and `restitution`, and the `mass` of the `RigidBody`, split by their volume. `onCollide` and `onBodyContact` still tell about each other entity once per step.
- **A kinematic body walks with the Collider's own shape alone**: it stops, stands and gets out of a wall by it, and the Navigation Grid measures the walker by it. The extra shapes go with it, solid or sensor to everything else, and do not stop its walk, so they may pass through a wall.
- **One bad shape leaves the entity with no body**, with one warning that names it, such as `shapes[1]`; `validate_project` reports it as `invalid-collider-param` at the same place.
- **The Runtime Snapshot** adds `shapes`, the names of the extra ones, to the bodies that have them.

What changes in a scene that does not use them:

- **The reach of a `Door`** whose Collider is a capsule or a sphere, on an entity with an uneven `scale`, is now as round as the body the engine builds: a sphere's radius takes the largest of the three scales, and a capsule's the larger of x and z. Before, each axis took its own scale, so the reach was narrower than the body.
- **The feet of a body** whose Collider is a `mesh` or a `hull`, on an entity with a negative `scale.y`, are where its bottom is. A Route to it or for it was planned from the wrong height.
- **The warning of a `mesh` or a `hull` with no body** says why: the file failed to load, has no triangles or is damaged and how, or the hull has no volume or cannot be made.
- **`authoringDefaults`** of the `Collider` gains `shapes: []`, so a test pinning its defaults adds it.
- **`ParamSpec.kind`** gains `'list'`, a list of objects whose fields the new `item` describes, which the editor edits item by item. **New exports**: `colliderShapes(collider)`, the shapes of a Collider at its entity's scale, and the types `ExtraColliderShape`, `PlacedColliderShape` and `ListItemSpec`. `ModelGeometry` gains `problem`, why a file has no triangles.

## Migrating to 0.36.0: cylinders, and colliders with the shape of a glb

A 3D `Collider` can be a cylinder, or take its shape from the glb that the `Model` on its entity draws (issue #466, ADR 0070). A scene that does not use them simulates exactly as before. What is new:

- **`shape: 'cylinder'`** uses `radius` and `height`, its total height.
- **`shape: 'mesh'`** is the glb's triangles, for the fixed things and the sensors of the level: a stair, an arch, a whole room. **`shape: 'hull'`** is its convex hull, for something that moves:

  ```json
  [
    { "name": "Stairs", "components": [{ "type": "Model", "props": { "src": "src/art/stairs.glb" } }, { "type": "Collider", "props": { "shape": "mesh" } }] },
    { "name": "Rock", "components": [{ "type": "Model", "props": { "src": "src/art/rock.glb" } }, { "type": "Collider", "props": { "shape": "hull" } }, { "type": "RigidBody" }] }
  ]
  ```

- **The body appears when the file arrives**, so a level has to be ready before anything stands on it. Await `game.assets.ready()` before the first step, as every template does. To change scene during play, preload the files of the next one first:

  ```ts
  await game.assets.preload(['src/art/cave.glb'])
  game.loadSceneByName('cave')
  ```

- **A mesh is a surface with no inside.** What is all within a closed one touches nothing, and a character that starts with its centre already past a face has no assured way out of it: only one whose centre is still outside gets out by itself. For something solid, use a `hull` or one of the simple shapes.
- **`validate_project`** reports a `mesh` beside a `RigidBody`, and a `mesh` or a `hull` with no `Model` with a `src`, as `invalid-collider-param`. At runtime such a Collider creates no body and warns once.
- **The Runtime Snapshot** adds `shape` to the bodies of the three new shapes, and lists a `mesh` or a `hull` that has no body with the reason in `noBody`, unless it was refused for its params, such as a bad `offset` or a bad extra shape: that one only warns.
- **New exports**: `MODEL_COLLIDER_SHAPES`, `ModelGeometry` and `game.assets.modelGeometry(url)`. `ColliderShape` and `COLLIDER_SHAPES` have three more values, so an exhaustive `switch` over the type has to name them.

## Migrating to 0.36.0: drawing 3D scenes between two steps

`GameOptions.interpolate` now works in 3D scenes too (issue #464, ADR 0071): entities, particles and the camera are drawn between the last two Simulation Steps, in their position and their rotation, and so is the skeleton of each animated `Model` in view (issue #469, ADR 0074). A game that does not set the option draws exactly as before and has nothing to migrate. In a game that already sets it, this changes in its 3D scenes:

- **What is seen is up to one step late**, 17 ms at normal speed, as in 2D. Steps, and everything the game reads, bones and `poseHash` included, are the same as before.
- **The limbs of a character move in every frame**, and what hangs from a bone goes with the bone that is drawn. Scale and morph targets still change once per step.
- **`game.stepFraction`** is no longer always 1.
- **An entity that jumps to another place** needs `entity.markTeleport()`, or one step of the jump is drawn as a sweep. The same goes for one that turns to face elsewhere at once. A respawn, a scene load and a restored Save do not need it.
- **A bone that the game puts in another pose at once** from `onUpdate` sweeps for one step too, unless the entity calls `markTeleport()`.
- **A camera without `follow` that the game moves from one place to another at once**, such as a cut between two shots, needs `game.placeSceneCamera()` after the move, or it sweeps too. `markTeleport()` does not cover it.
- **What the game places itself in `onFrame` from `entity.position`** no longer matches its entity, which is drawn up to one step behind it, so it can shake against it as it moves. Hang an object from `entity.node`, or draw it at `game.stepFraction`. Move the camera in `game.onUpdate` instead, and it is drawn between the two steps with the entity.
- **A bone that the game turns in `onFrame` and an `Animator` also moves** shakes. Give the turn to `setBoneTurn` ([Turn a bone over the clip](#new-in-0400-turn-a-bone-over-the-clip)), or turn it in the `onUpdate` of a component with `updateAfter: ['Animator']`.

The third-person demo and new third-person projects set `interpolate: true`. A project created earlier does not change: to take it, add `interpolate: true` to the `new Game({ … })` of its `src/main.ts`.

[Drawing between two steps](#drawing-between-two-steps) has the details and an example.

## Migrating to 0.36.0: a limit of lights that cast shadows

`render.shadows.maxLights` limits how many PointLights and SpotLights of a 3D scene cast a shadow at once, from 0 to 4 (issue #458, ADR 0067; see **Limit of lights** in [Lighting and Post Effects](#lighting-and-post-effects)). A scene without the field has no limit, as before.

- **The Runtime Snapshot** adds `maxLights` to `lighting.shadows`, and `casting` to the `shadows` of each light: whether it casts now, where `enabled` says that it may.
- **The shadow of a PointLight that moves** follows it on what stands still too. A wall could keep the shadow of where the light had been, with a limit or without one.
- **The third-person demo and new third-person projects** set `maxLights: 2`. A project created earlier does not change: to take it, add the field to `render.shadows` in its scene.

## Migrating to 0.36.0: a kinematic body gets out of a wall

A 3D kinematic body that starts partly inside a wall (a spawn, a teleport, a save) gets out of it by itself while it stands still, by the shortest level way (issue #459, ADR 0069). Before, it stayed in until it walked out. There is nothing to turn on, and a body that overlaps nothing moves as before. If a scene starts a body inside something solid:

- **What pushes it out** is what stops its walk and does not move: solid colliders without a `RigidBody`, whatever their `layer` and the body's `collidesWith`, except those it goes through by [`passesThrough`](#new-in-0410-characters-that-go-through-each-other), which push nothing out of themselves.
- **With no way out** (buried, squeezed between two walls, or with a crate in the way) the body stays exactly where it is, without falling, until it walks.
- **A body whose own `Collider` is a sensor** stays where it was put, as before.
- **`linearVelocity` does not show the way out**, so it starts no walk clip.
- **It holds on every step without a level move asked**, not only at the start: a script that writes the position of a kinematic body into a wall sees it come out.
- **Inside the side of a step or a low platform**, a body that stood still used to be lifted onto it; now it gets out sideways when that is the nearest way.

## Migrating to 0.36.0: clips on part of the body

An `Animator` can play a clip on part of the skeleton over what the rest of the body plays (issue #460, ADR 0068): the arms hold a shield up while the legs walk or run. It can also add a clip to the pose below (issue #465, ADR 0073): the character flinches and keeps running. A scene that uses neither plays exactly as before. What is new:

- **`layers`**, `{ <name>: { bones, clip } }`, names parts of the skeleton: each bone of `bones`, by its name in the glb, takes everything under it, and `clip`, if any, plays from the start:

  ```json
  { "type": "Animator", "props": { "initialClip": "Idle", "layers": { "arms": { "bones": ["upperarm.l", "upperarm.r"] } } } }
  ```

- **`playLayer(layer, clip)`** and **`stopLayer(layer)`** play a clip there and give the bones back to the body, fading as `play` does. A clip that must end on a layer needs `loop: false` in `clips`; its bones go back to the body on their own, and **`layerFinished(layer)`** says so. `play`, `clipFinished` and the `StateMachine` keep to the rest of the body.
- **`mode: "additive"`** in a layer adds its clip to the pose below, on its `bones` or, without `bones`, on the whole body. What it adds is how far the clip goes from its own first frame or from the first frame of the clip that `reference` names, which a clip that holds a pose needs:

  ```json
  "layers": { "hit": { "mode": "additive" }, "lean": { "mode": "additive", "bones": ["spine"], "clip": "Lean", "reference": "Idle" } }
  ```

- **`setLayerWeight(layer, weight)`** says how much of it the pose takes, from 0, which is exactly the pose below, to 1, where every additive layer starts: a soft hit or a strong one. It holds until the next call, whatever the layer plays.
- **The Runtime Snapshot's Animator** adds `layers`, with the `current` clip and the `weights` of each, and the `mode` and the `weight` of an additive one, only for an Animator that has them.
- **`authoringDefaults`** of the `Animator` gains `layers: {}`, so a test pinning its defaults adds it.
- **`validate_project`** adds the errors `invalid-layer` and `missing-layer-bone`, and extends `missing-clip` to a layer's `clip` and `reference`.
- **New types**: `AnimatorLayer` and `AnimatorLayerState`.

## Migrating to 0.35.0: clips made for another skeleton

An `Animator` can play the clips of a glb whose skeleton is not its Model's, once a bone map says which bone is which (issue #449, ADR 0029). A file listed as before plays exactly as before: the same clips, not converted. What is new:

- **`boneMaps` in `src/game.json`** holds the project's bone maps by name. Write each one once per pair of skeletons, with the names the glbs give their bones; every character that needs it names it:

  ```json
  "boneMaps": {
    "library-to-hero": {
      "hips": "Hips",
      "bones": { "pelvis": "Hips", "upperarm.l": "LeftArm", "lowerarm.l": "LeftForeArm" }
    }
  }
  ```

  `hips` is the Model's own hips, the one bone that moves in space. Each key of `bones` is a bone of the animation file and its value the Model's bone; a bone the map does not name keeps matching by its own name, so list only what differs.
- **An entry of `animationFiles`** is a file, as before, or `{ "file": "src/art/library.glb", "boneMap": "library-to-hero" }`. In TypeScript the prop is now `(string | MappedAnimationFile)[]`: code that read its entries as text narrows them first.
- **A project made before 0.35.0 adds one line** to the registry in its `src/main.ts`, beside `prefabs` and `ui`, or the game does not see the maps (the editor does): `boneMaps: settings.boneMaps,`. It needs `"boneMaps"` in `src/game.json`, `{}` at least.
- **New exports**: `BoneMap`, `BoneMapPairs`, `boneMapOf`, `boneMapPairs`, `pairBones`, `MappedAnimationFile`, `RetargetRequest`, `RetargetedClips`, `game.assets.retargetedClips` and `SceneRegistry.boneMaps`.
- **The same names with another rest pose** (arms down in the file, open in the Model) put the limbs in the wrong place, as before, until the entry names a map: one with the `hips` and an empty `bones` is enough.
- **A changed `animationFiles` on a running character** no longer shows its rest pose. The character holds the pose it has, and root motion moves it no further, until the files load; then the last clip asked for plays, one asked for right after the change too, or, when no file has it, the one that was playing. Meanwhile `current` is undefined, `clipsPending` is true, `clipFinished` is false and `inspect_runtime` shows `loaded: false`.

## Migrating to 0.35.0: the look of a new third-person project

The third-person demo, and the scenes of a project created from it, turn on `render.post.hdr` and `bloom`, raise their Ambient Light to 0.9 because the tone mapping darkens midtones, and give each torch a `ParticleEmitter3D` flame. A project made before keeps its own scenes and tiles as they are. To get the look, copy `"post": { "hdr": true, "bloom": {} }` into the `render` of a scene.

## Migrating to 0.35.0: particles in 3D scenes

A 3D scene can emit dust, sparks, smoke or flames (issue #440). Nothing changes for a game that does not use it; what is new:

- **`ParticleEmitter3D`** has the fields of the 2D `ParticleEmitter` with a third axis on its vectors, and an `intensity` that makes its particles brighter than white (issue #453). The four archetypes register it. See [Particles in 3D scenes](#particles-in-3d-scenes).
- **`ParticleEmitter3D.previewStep(dt)`** and **`previewReset()`** play and end the particles of one emitter while `game.simulate` is false, and do nothing while it is true: the editor shows the selected emitter with them. A changed field shows in the particles born after it, except `blend`, which changes them all at once, `capacity`, which starts empty again, and `texture`, which builds them again.
- **`ParticleEmitter`** keeps its fields, its saved scenes and its behavior: the same seed gives the same particles as before.
- **`projectIsometric(lx, ly, target)`** takes an optional third argument, a point it writes the result into instead of making a new one.

## Migrating to 0.35.0: ambient occlusion in 3D scenes

A 3D scene can darken its Ambient Light in corners and contacts with `render.post.ambientOcclusion` (issue #451, ADR 0066; see [Lighting and Post Effects](#lighting-and-post-effects)). It is off by default. The `post` of every Runtime Snapshot and the `PostEffectsState` type gain `ambientOcclusion`, null while off, so a test pinning the whole `post` adds it.

## Migrating to 0.34.0: named touch buttons and a public input release

A project's own touch controls can have any number of buttons, and a game can let go of the input itself (issue #416, ADR 0045). The default `touch-controls` piece, `Touch:A` to `Touch:Y` and the stick's codes work exactly as before; what changes:

- **Named touch buttons** (new): any `data-touch` name in a project's `src/ui/touch-controls.html` is a button, bound by `Touch:` and that name: `data-touch="Order"` by `"order": ["Touch:Order"]`. See [Touch controls](#touch-controls).
- **`game.input.releaseAll()`** (new) lets go of every key, mouse button, pad control and touch control and centres the on-screen stick, for a game that opens its own menu. It replaces a fake `blur` event on `window`.
- **A `data-touch` with a name of its own** that no Action binds is now hidden, as `A`, `B`, `X` and `Y` are. A piece that already used the attribute for something else renames it.
- **A mistyped `Touch:` code** (`Touch:Ordr`) warns on the game's first frame, once the bindings are compared with the piece, instead of when the `Input` is made. Only `Touch:` with no name, `Touch:stick` and `Touch:knob` still warn there.
- **`TOUCH_CODES`** lists the default piece's codes, which the editor's **+ touch** picker offers, and no longer every code an Action can bind. A name of the project's own is written in `src/controls.json` by hand.

## Migrating to 0.34.0: movement reads the Solids near it

2D movers test the Solids near them instead of every Solid of the scene (issue #397, ADR 0065). A body that only moves along with its entity, as every stock one does, ends where it did, with the same contacts in the same order; what changes:

- **`nearSolids(entity, bounds)`** (new) returns the Solids `entity` can touch inside `bounds`, in `sceneSolids`' order. `resolveSolidAxis`, `snapToSolidGround` and `solidsUnderfoot` read it when they get no `solids`, and so do the stock motors, the 2D `Chaser`, `moveSolid` and `DynamicBody`. A mover that kept a grid of its own can drop it.
- **A `body()` that grows or shifts as its position changes passes `solids`.** Without them, `resolveSolidAxis`, `snapToSolidGround` and `solidsUnderfoot` read the Solids around where the body stands at the two ends of the move, so one that reaches farther in between can pass through a Solid that used to stop it. Give them `nearSolids` around everywhere it reaches, or `sceneSolids(game, entity)`, which is what they read before. `moveSolid` takes no `solids` for the bodies it carries, so a `getSolidRider()` body must only move along with its entity.
- **Add a Solid with `entity.add`**, never with `entity.components.push`: a pushed one may stop nothing. See [Solids near a mover](#solids-near-a-mover-2d).

## Migrating to 0.34.0: render quality options

A game chooses its antialiasing and how finely it draws, without touching the renderer (issue #408). A game that sets neither draws exactly as before; what changes:

- **`GameOptions.antialias`** (new, default `true`) set to `false` turns MSAA off, on the canvas and in the Post Effects. It is chosen when the game starts. It saves GPU time on phones and integrated GPUs, and sprites whose edges are already soft lose nothing.
- **`GameOptions.maxPixelRatio`** (new, default `2`, a number greater than 0) caps the drawing-buffer pixels per CSS pixel. The game draws at the screen's density up to the cap.
- **`game.maxPixelRatio`** (new) reads the cap and changes it while the game runs, from the next frame on: for a quality menu, or for a game that lowers it when its own frames take too long. The engine never lowers it by itself.

```ts
const game = new Game({ canvas, antialias: false, maxPixelRatio: 1.5 })
game.maxPixelRatio = 1 // later, from a quality menu
```

Under a fixed `resolution`, a lower cap saves little GPU time in a scene that has Post Effects (the ambient occlusion alone aside) or is pixel-perfect, because the scene is still drawn at that resolution. With lights alone the scene follows the cap, and only the light-map stays at the resolution. A pixel-perfect scene also keeps its whole scale, so with a low cap the picture may be smaller on the screen.

## Migrating to 0.34.0: a hook per drawn frame

Work that only feeds the picture, such as rain, wind or smoke, can run once per drawn frame instead of once per Simulation Step (issue #396). `onUpdate` works exactly as before; what changes:

- **`Component.onFrame()`** and **`game.onFrame(fn)`** (new) run once per drawn frame, however many steps the frame ran. `game.onFrame` returns the unsubscribe and, like `game.onUpdate`, stays registered across scene changes. See [Component lifecycle](#component-lifecycle) for what goes in each hook.
- **A component that already has a method named `onFrame`** renames it, or the engine now calls it on every drawn frame.
- **A component that posed as a y-sort participant** to run once per drawn frame moves that work to `onFrame`, which needs no `render.sort`.

## Migrating to 0.34.0: walls, masks and blocked blows

A `MeleeAttack` respects its mask in 2D and can respect walls, and a target can block or change the damage it takes (issue #413). What changes:

- **A 2D `MeleeAttack` hurts only the layers its attacker's `Hitbox` mask names**, as the `Collider` mask already does in 3D. With the default mask `['*']`, or without a `Hitbox`, it hurts everyone as before. **An attacker with a narrow mask may stop hurting something it hurts today:** one whose mask is `['player']` no longer hurts other enemies, nor a crate on another layer. Add the layers it should hurt to its `collidesWith`, which also makes its components hear `onCollide` for them.
- **`MeleeAttack.blockedByWalls`** (new, default `false`) keeps a target safe when a wall crosses the line between the two centres, in 2D and in 3D. A one-way Solid stops only a blow coming down onto its top, as it does a `game.query.ray`. `authoringDefaults(MeleeAttack)` gains it, so a test pinning those defaults adds it.
- **`Component.modifyDamage(amount, source?)`** (new, optional) returns what is left of a hit on its entity before `Health` takes it, and 0 blocks it. It applies to melee blows, projectiles, hazards and every other finite `Health.damage`; infinite damage (a fall out of bounds, a crush by a moving platform) asks no component. A component that already had a method of that name is now called on every hit, and a scene prop of that name is dropped with a warning.
- **`blocked`** (new) goes out on `game.events` for each blocked hit, with `{ entity, amount, source }`; `isBlockedEvent` and the `BlockedEvent` type (`@waica/behaviors`) read it. A blocked hit emits no `damage`, and a blocked `Projectile` is gone without its `hitSound`.

See [Armor and shields](../behaviors/README.md#armor-and-shields) and [Melee attacks](../behaviors/README.md#melee-attacks).

## Migrating to 0.34.0: drawing between two steps

A 2D game can draw between its last two Simulation Steps, so movement looks even on a display faster than 60 Hz (issue #411, ADR 0014). A game that does not ask for it draws exactly as before; what changes:

- **`GameOptions.interpolate`** (new, default `false`) turns it on when the game starts. Steps, and every position the game reads, are the same with it on and off.
- **`entity.markTeleport()`** (new) says that an entity goes to another place at once. Without it, one step of that jump is drawn as a sweep.
- **`game.stepFraction`** (new) reads where between the two steps a frame is drawn, for work of your own in `onFrame`.

See [Drawing between two steps](#drawing-between-two-steps).

## Migrating to 0.34.0: time scale

A game can run its whole simulation slower or faster, for a slowdown on a heavy hit or a double-speed setting (issue #412, ADR 0014). A game that leaves it at 1 runs the same steps in the same frames as before; what changes:

- **`game.time.scale`** (new, default `1`) multiplies the elapsed time before it becomes Simulation Steps. Every step keeps its length, so timers, combat and collisions give the same results and only take longer, or less, to happen. It replaces a wrapper around `game.tick` that hands it a slower clock.
- **A short tap on a pad or on the touch stick**, one that starts and ends between two steps, now counts as a press at any speed, as one on a key, a mouse button or a touch button did. For that the pad is also read in a frame that runs no step, so its tap has to last until a frame reads it.

See [Time scale](#time-scale-slow-motion-and-double-speed).

## Migrating to 0.34.0: one upload per image

Sprites, tilemaps and particles that show an image with the same `pixelArt` now share one upload to the GPU (issue #428). Only a batched `Sprite` with `shape: 'circle'` still uploads it apart. No API changes; what does:

- **Particles with `pixelArt: false`**, the default, now filter with mipmaps, as sprites do. An image drawn smaller than its size looks slightly softer.
- **Code that writes on the `material.map` of a component's own mesh**, whether a sprite's under `render.batch: false`, a Tilemap's or an emitter's, now changes everything that shows that image with the same `pixelArt`. For a texture that is only yours, draw a copy from `game.assets.texture()` and dispose it yourself: the engine no longer does.
- **Code that reads the frame of an `AnimatedSprite` from `map.offset` and `map.repeat`**, under `render.batch: false`, now always reads the whole image. The frame is in the UVs of the mesh's geometry.

## Migrating to 0.33.0: one-way platforms and slopes

2D platformers get One-way Solids and Walkable Slopes in the engine's own solver (issue #286, ADR 0036). Every scene file loads as it did and a level with neither plays as before, except where noted:

- **`Solid.oneWay`** (new, default `false`) makes a Solid stop only a body coming down onto it from outside it, and a physical ray (`game.query.ray`) only when the ray goes down onto a face that looks up. Every hand-rolled mover gets it through `resolveSolidAxis`, whose options take `passThrough` (new), a set of Solids a move ignores entirely. `DynamicBody` never pushes a body out of a one-way Solid it starts inside.
- **`PlatformerMotor.maxSlope`** (new, degrees, default `45`) is the steepest surface the motor walks up and down. It also changes flat levels slightly: walking off a step no taller than the rise of one Simulation Step's run (0.15 at the default 9 units per second) snaps down to the floor below instead of falling, so it plays no landing squash and no `fall` signal, and, at the default `maxSlope`, a vertical step no taller than 1/32 is walked up. A motor against a walkable slope in the air keeps its horizontal speed. `maxSlope: 0` turns the climb and the snap off, so on Solids that are not one-way the motor moves as before.
- **`PlatformerMotor.dropThrough()`** (new) drops through the one-way Solids under its feet. The `player` role calls it when `down` is held as a jump fires; on any other ground the press is still a jump. The platformer archetype binds `down` (`ArrowDown`, `KeyS`, the left stick and the D-pad down); a project created earlier adds that binding to `src/controls.json` to drop through.
- **New exports**: `walkSolidSlopes`, `snapToSolidGround`, `solidsUnderfoot`, `slopeRise` and their option types (`SolidBodyOptions`, `SolidWalkOptions`, `SolidSnapOptions`).
- **New glTF reader exports** (issue #212), the reader behind `glbClipNames` that the MCP reads its model files through: `parseGlbDocument(bytes)` (a glb's JSON chunk as an object, or `null`), `parseGltfDocument(text)` (the same for a `.gltf`'s text), `gltfClipNames(document)`, and, for a host that reads only the head of a file, `GLB_HEAD_BYTES` and `glbJsonChunk(head)` (where the JSON chunk starts and the length the file announces, which the caller bounds by the file's size).
- **`authoringDefaults`** of `Solid` gains `oneWay: false` and that of `PlatformerMotor` (`@waica/behaviors`) `maxSlope: 45`, so a test pinning those defaults adds them.
- **`validate_project`** reports a `oneWay` that is not true or false as `invalid-solid-param` and a `maxSlope` outside 0 to 89 as `invalid-platformer-motor-param`.
- **`@waica/archetype-platformer`** adds the `tiles/ledge` (a one-way platform) and `tiles/ramp` (a polygon `Solid` drawn by `waica-ramp.png`) prefabs, and its demo scene a ledge under the coin that used to be out of reach, and a ramp up to a plateau at the right wall. A project created earlier keeps its own scene and prefabs.

Tilemaps get **Tall Tiles** (issue #288, ADR 0041): tiles that stand up out of the map and y-sort with the sprites. A map that declares none draws exactly as before.

- **`Tilemap.tallTiles`** (new, default `[]`) lists `{ tile, height }`: `tile` is the painted base cell of the tileset, `height` how many sheet cells stack upward from it. **`Tilemap.tallLayer`** (new, default `0`) is the layer band they stand and y-sort in. See [Tall Tiles](#tall-tiles-2d).
- **A `Tilemap` is a y-sort batch participant** (`isYSortBatchParticipant` is now true for it), contributing one entry per painted Tall Tile and none otherwise. Its Tall Tile quads hang after its merged mesh, under the frame at its entity's `node.children[0]` (ADR 0064).
- **New exports**: `tallTileHeights`, `tallTileProblems` and the `TallTile` type.
- **`authoringDefaults`** of `Tilemap` gains `tallTiles: []` and `tallLayer: 0`, so a test pinning those defaults adds them.
- **`validate_project`** reports Tall Tiles it cannot draw as written, and a `tallLayer` that is not a number, as `invalid-tilemap-param`.
- **`@waica/archetype-isometric`** adds the `tiles/walls` prefab (a Tilemap whose tileset is the wall cube, one Tall Tile two cells high and solid) and drops `objects/wall`: the dungeon paints its walls with one `Walls` Tilemap instead of 43 wall entities, and its `Ground` override sets `solidTiles: []`. A project created earlier keeps its own `objects/wall` prefab and wall entities, which draw as before.

## Migrating to 0.33.0: slopes underfoot, steep slides and one-way tiles

The platformer motor stands on slopes with its feet on the surface, slides down steeper ones, and Tilemaps paint one-way tiles (issue #342, ADR 0059). A level with no slope and no one-way tile plays as before, except where noted:

- **`PlatformerMotor`** stands on a Walkable Slope on a Pointed Underside: its hitbox stays a box everywhere else, and on a slope its center sits on the surface instead of a corner's float above it (0.225 on the platformer demo's ramp). How it stands on a ledge, walks off it and lands on a corner is unchanged.
- **Steep slopes slide.** A surface steeper than `maxSlope` that alone holds the motor up slides it down, not grounded (no jump, coyote time running out), gravity adding along the surface up to `maxFallSpeed`. It used to stand there. A motor wedged between steep surfaces falling away both ways stands. With **`maxSlope: 0`** every tilted surface is steep, so the motor now slides down any slope it lands on; on level Solids it still moves as before.
- **`Tilemap.oneWayTiles`** (new, default `[]`) lists the tiles whose cells are One-way Solids; a tile listed there needs no place in `solidTiles`. Light occlusion still reads `solidTiles` alone. `authoringDefaults` of `Tilemap` gains `oneWayTiles: []`, so a test pinning those defaults adds it, and `validate_project` reports a `oneWayTiles` that is not a list of whole tile numbers as `invalid-tilemap-param`. An empty cell (a negative tile) never collides or stops light, even with `-1` in `solidTiles` or `oneWayTiles`; it used to when listed.
- **The Navigation Grid** (`buildNavigationGrid`, `@waica/behaviors`) counts a cell a One-way Solid covers as walkable, and its `canStep` stops a step down into one from outside it. It used to count it as blocked.
- **`resolveSolidAxis`** re-resolves a contact against any Solid the body passed through between samples, so a move never ends inside a Solid it started outside of.
- **New options and exports**: `solids` on `SolidAxisOptions` and `SolidBodyOptions` (the Solids a move moves among, read from the scene when absent), `onContact` on `SolidSnapOptions`, and `solidFooting`, `solidsOverlapping` and the `SolidFooting` type.
- **`@waica/archetype-platformer`** registers `Tilemap`, so a platformer level can paint its jump-through ledges. Its demo keeps its tiles as entities.

## Migrating to 0.33.0: moving platforms

A 2D `Solid` can move and carry the player (issue #315, ADR 0042). Every scene file loads as it did, and a Solid moved by setting its entity's position still carries and pushes nothing; what changes:

- **`moveSolid(solid, dx, dy)`** (new) moves a Solid's entity along x, then y, carrying the bodies that stand on it, pushing out of its way the ones it runs into, and returning the entities it squashed against another Solid. A one-way Solid carries and lifts from below only, and squashes nothing.
- **`SolidRiderProvider`** (new) is the seam a body opts in through: `getSolidRider()` returns its `{ entity, body, passThrough }`, or null. `isSolidRiderProvider` (new) tests for it. `PlatformerMotor` (`@waica/behaviors`) implements it.
- **`ParamSpec.kind`** gains `'vector2-list'`, a list of `[x, y]` points the editor edits one row per point.
- **`MovingPlatform`** (new, `@waica/behaviors`, 2D) moves its entity along `path`, a list of `[x, y]` offsets from where it starts, at `speed`, pausing `pause` seconds at each point it reaches, back the way it came or, with `loop`, round again; a body it squashes takes lethal damage. `validate_project` reports a broken `path`, `speed`, `pause` or `loop` as `invalid-moving-platform-param`.
- **`@waica/archetype-platformer`** adds the `tiles/shuttle` (a solid platform four units right and back) and `tiles/lift` (a one-way platform four units up and down) prefabs, and its demo scene a shuttle over the pit in place of the still platform there and a lift by the left wall up to a new coin. A project created earlier keeps its own scene and prefabs.

## Migrating to 0.33.0: root motion

A 3D clip can move its entity (issue #207, ADR 0046). Every scene file loads as it did and a clip without the new flag plays in place as before; what changes:

- **`clips.<name>.rootMotion`** (new, on the `Animator`'s `AnimatorClipOverride`) set to `true` moves the entity by the clip's root travel on x and z, step by step, and holds the root bone still there. See the Animator bullet under [3D scenes](#3d-scenes).
- **`RigidBody.displace({ x, z })`** (new) moves a kinematic body that much more on its next Simulation Step, through the character controller, on top of `desiredVelocity`.
- **The Runtime Snapshot's Animator** adds `rootMotion`, the `{ x, z }` root motion asked to move the entity by on the last step (`{ x: 0, z: 0 }` without it; a kinematic body may move less, as the controller stops it at a wall); a test that compares a whole Animator state adds it.
- **`@waica/archetype-third-person`'s Player** moves by its `Dodge_Forward` clip's root travel (`rootMotion: true`): the roll goes about 0.25 farther, and the mesh no longer runs ahead of the capsule and slides back as the roll ends. A project created earlier keeps its own `src/characters/player.character.json`; add `"rootMotion": true` to its `Dodge_Forward` override to take it.
- **`CharacterMotor`'s roll** faces its direction from its first step instead of turning toward it at `turnSpeed`, so a dodge clip with root motion travels where the roll goes. A roll started away from the facing no longer plays sideways for its first third of a second.
- **The editor's clip overrides** gain a "root motion" checkbox per clip.

## Migrating to 0.33.0: touch controls

A game can be played on a phone or a tablet (issue #298, ADR 0045). A project whose `src/controls.json` binds no `Touch:` code shows and plays exactly as before; what changes:

- **`Touch:` binding codes** (new) are the on-screen stick's halves (`Touch:StickLeft`, `Touch:StickRight`, `Touch:StickUp`, `Touch:StickDown`) and its buttons (`Touch:A`, `Touch:B`, `Touch:X`, `Touch:Y`), declared beside keys, `Gamepad:` and `Mouse:` codes. See [Touch controls](#touch-controls).
- **`GameOptions.touchControls`** (new, default `'auto'`) and **`game.ui.touchControls`** (new: `mode`, `visible`) decide when they show. **`GameUi`**'s constructor takes a third, optional argument, `GameUiOptions` (`input`, `touchControls`); without an `input` its touch controls never show.
- **`game.ui.names()`** lists `touch-controls` once the controls have shown, since the engine defines its default piece then.
- **The audio unlock** listens on the canvas's parent, where the UI overlay mounts, instead of on the canvas alone, and a touch or a pen unlocks when it lifts rather than when it lands, as browsers let audio start only then.
- **New exports**: `TOUCH_CODES`, `TOUCH_CODE_PREFIX`, `TouchControls`, `TOUCH_CONTROLS_PIECE`, `TouchControlsMode` and `GameUiOptions`.
- **`@waica/archetype-platformer`**, **`@waica/archetype-topdown`** and **`@waica/archetype-isometric`** bind `Touch:` codes (the stick, A, and in isometric B). A project created earlier keeps its own `src/controls.json` and adds them there, by hand or with the editor's **+ touch** picker, to show the controls.

## Migrating to 0.33.0: archetype manifest format 1

An archetype package waica does not ship now works in the editor and with the MCP (issue #303, ADR 0051), so the Archetype Manifest has a format:

- **`ArchetypeManifest`** requires **`waicaArchetype: 1`** (`ARCHETYPE_FORMAT`) and **`space`** (`'2d'` or `'3d'`), the space every one of its scenes draws in. The four shipped archetypes declare both; a manifest typed by hand adds them.
- **`archetypeManifestProblems(value)`** (new) lists every rule of format 1 a value breaks, as sentences (`space must be "2d" or "3d"`); an empty list means it is a manifest the editor and the MCP load. **`isArchetypePackageName(name)`** (new) tells an npm package name, scoped or not. **`archetypeManifestEntry(packageJson)`** (new) names the file a package's `./manifest` export points at (a `./` path, or its `import`, else its `default` condition), the one both tools load.
- A Project names a third-party archetype in `src/game.json` as `archetypePackage`, beside `archetype`. How to write one: [docs/archetype-packages.md](https://github.com/chichex/waica/blob/main/docs/archetype-packages.md).

## Migrating to 0.33.0: animation-contract checks

A character's clips are checked against its archetype's directional Animation Contract facing by facing (issue #202, ADR 0047). Nothing changes at run time; what changes:

- **`clipCoverage(animation, clips, clip)`** (new) says, for each facing the contract declares, where the clip that plays there comes from: `drawn` (its own `<clip>-<facing>`), `borrowed` (another facing's, through the directional fallbacks, mirrored when `flip`), `plain` (the facing-less `<clip>`), `stand-in` (another state's, through the state fallbacks) or `missing`. It runs the walk `resolveDirectionalClip` runs, which is unchanged.
- **`directionGaps(animation, clips, clip)`** (new) lists the Direction Gaps of a clip drawn for some facings: one per clip to draw, with the facings it covers. **`drawnFacings(animation)`** (new) lists the facings a sheet draws, the ones no directional fallback covers. **`isPlayableClip(clips, clip, animation)`** (new here, from the MCP) tells whether a clip plays at every facing.
- **`validate_project`** reports a Direction Gap as `missing-direction`: a warning where another state's clip stands in, and, where nothing plays, an error for a written-out clip as `missing-clip` was. It also checks a state's clip names against an archetype's own `waica:` glb model. The editor's clip warnings follow the contract too: in the top-down and isometric archetypes they no longer report the stock characters' clips as missing.

## Migrating to 0.33.0: entity parenting

An entity can hang from another, or from a bone of its Model, in 2D and 3D (issue #299, ADR 0050; issue #361, ADR 0060). A scene without `parent` loads and plays as before; what changes:

- **`entity.parent`, `children`, `bone` and `local`** (new) read the hierarchy; **`entity.attach(parent, { bone, keep })`** and **`entity.detach()`** (new) change it. `entity.position` and its node's rotation and scale stay world values for every entity. See [Entity parenting](#entity-parenting).
- **`SceneEntityJson.parent` and `bone`** (new): a scene's child names its parent, and its `position`, `rotation` and `scale` are local. **`game.spawnPrefab(ref, { parent, bone })`** spawns a prefab hanging from an entity.
- **A `bone` may be a Bone Path** (`"Squire/hand.r"`, the `hand.r` under `Squire`) for a glb that repeats a node name; a plain name the file repeats takes the first in its tree order. Names compare as three keeps them against the file's own, so three's renamed `handr_1` names nothing.
- **A 2D child mirrors with a flipped parent**: under an entity whose Clip Target draws flipped (`flipX`, what a directional clip's `flip` fallback sets), it stands, turns and draws mirrored across it, as under a parent turned by a negative x scale, and its own children with it. **`ClipTarget.flipX`** (new, optional) reads the mirror. In an isometric scene a mirrored parent swaps its child's local position, `(x, y) -> (y, x)` (issue #385, ADR 0063): a child at `(0.5, -0.5)`, one unit east on screen, stands one unit west when the parent turns, where it stood half a unit above it before. A frame mirrors when it reflects the screen's plane, so a parent at `scale: [-1, -1, 1]` turns its children half round and one at `scale: [1, -1, 1]` mirrors them across the screen's horizontal axis. **`childWorldMatrix`, `childLocalMatrix`, `swapsChildAxes` and `ChildFrame`** (new) are that frame, which the editor's reparenting reads too, with **`resolveRenderPolicy`** (new export), the engine's reading of a scene's render block.
- **`applyTransformJson`** writes a child's local transform; **`applyWorldTransformJson`** (new) writes the world one for any entity, and **`authoredTransform(entity)`** (new) reads back what its scene entry declares.
- **Destroying an entity destroys its children first.**
- **A Save names a child by its path**: its ancestors' names, then its own. A Save written before keeps working, since a root's path is its name alone.
- **The Runtime Snapshot** adds `parent` (the parent's id) to a child's entry.
- **New exports**: `EntityAttachOptions`, `LocalTransform`, `sceneHierarchy`, `sceneSpawnOrder`, `SceneHierarchy`, `SceneHierarchyIssue`, `gltfNodeName`, `gltfNodeNames`, `gltfSceneNodes`, `GltfNode`, `boneMatches` and `BoneTreeNode`.
- **`validate_project`** reports `missing-parent`, `parent-cycle` and `unknown-bone` as errors and `ambiguous-parent`, `ambiguous-bone`, `bone-without-parent` and `parented-rigid-body` as warnings.
- **`@waica/archetype-third-person`'s demo** gives the Gate skeleton a sword hung from its `handslot.r` node. A project created earlier keeps its own scene.

## Migrating to 0.33.0: mirrored bodies

A 2D body's x offset and polygon mirror with its entity (issue #378, ADR 0062). A body centered on its entity, or on one that is never mirrored, collides as before; what changes:

- **A `Hitbox`, `Solid` or `DynamicBody` with an `offsetX`, or a polygon not symmetric across its entity,** stands mirrored across its entity's origin while the entity is mirrored: a negative world x scale or a Clip Target drawn flipped, not both. A child of a mirrored parent is mirrored too, so its box no longer needs to be centered on its origin. A prop placed with a negative x scale collides the way it is drawn.
- **`MeleeAttack`'s 2D swing and a 2D `Chaser`'s body** read their Hitbox the same way.
- **In an isometric scene** the mirror swaps the logical axes: a body's offsets, its width and height, and each polygon point's coordinates swap. A centered body that is not square changes.
- **New exports**: `isMirrored(entity)`, `collisionBody(component)`, `bodyLayout(component)`, `mirroredLayout(layout, projection)`, `BodyComponent` and `BodyLayout`.
- **The editor** draws and edits a collision box on an entity placed mirrored where it collides.
- **The stock archetypes**: only the isometric orc changes. Its 0.8 by 0.7 Hitbox reads 0.7 by 0.8 while its art draws flipped. Every other body an entity can turn with reads the same, and nothing asymmetric is placed mirrored. A Tilemap's Solids never mirror.

## Migrating to 0.33.0: a Tilemap ignores its entity's scale and rotation

A Tilemap draws on its grid whatever its entity's scale and rotation, a parent's included (issue #386, ADR 0064). It already collided, answered `cellAt` and `cellBounds` and blocked light there, but its mesh and Tall Tiles drew with its entity's scale and rotation. A Tilemap that nothing scales or turns draws as before; what changes:

- **A scaled, mirrored or turned Tilemap** draws at its own size, unmirrored and unturned, in the cells it collides in. So does one hung under a scaled, turned or mirrored parent (a parent's sprite flip included); it still follows its parent's position.
- **A Tilemap scaled on purpose** sets its `cellSize` instead: a map at `"scale": [2, 2, 1]` with `cellSize: 1` drops the scale and sets `cellSize: 2`, which draws it as before, its Tall Tiles included, and makes it collide where it draws. A map mirrored or turned on purpose is painted that way, its `cells` reordered. A scale that is not uniform has no equivalent, since cells are square.
- **`validate_project`** warns `tilemap-transform-ignored` about a Tilemap whose entity, or an entity it hangs under, has a `scale` other than `[1, 1, 1]` or a `rotation`.
- **Its mesh moved.** A Tilemap's merged mesh and its Tall Tile quads hang from a frame at its entity's `node.children[0]` that stands at the node's position without its rotation or scale; a test that read the mesh as `node.children[0]` reads `node.children[0].children[0]`.
- **The stock archetypes**: no stock Tilemap is scaled, turned or hung under a parent, so no stock scene changes.

## Migrating to 0.33.0: kinematic bodies on a large floor

A kinematic body no longer sinks into a large floor box (issue #336, ADR 0057). The engine snaps each body to its ground itself, because Rapier's own snap misread a large box and sank a capsule that walked diagonally across it. Every scene loads as before; what changes:

- **A kinematic body rests 0.02 above its ground**, not about 0.01. A test that pins its height, or a digest of its position, moves by that much.
- **A capsule authored exactly on its floor** stands still from its first step. Before, it sank and popped back out over about ten steps. One spawned or teleported inside its floor, less than its own height deep, is out of it on its first step.
- **`grounded` is false while a kinematic body rises**, however slow the jump, so a second `jump()` waits for the landing.
- **`@waica/archetype-third-person`'s blank scene**: the Player stays on its 24 × 24 ground on every diagonal. Before, it could end 0.22 under the ground after one crossing.

## Migrating to 0.33.0: prefab children

A prefab can hold child entities, which every instance of it spawns (issue #362, ADR 0061). A prefab without `children` spawns as before; what changes:

- **`PrefabJson.children`** (new): a flat list of the prefab's children, each with a `name`, an optional `parent` (another child) and `bone`, a local transform and its own `components`. See [Prefab children](#prefab-children).
- **`SceneEntityJson.childOverrides`** (new): an instance's overrides of its prefab's children, by child name.
- **Spawning an instance spawns its children** (a scene's entry, `spawnFromJson`, `game.spawnPrefab`), and destroying it destroys them. In a scene they spawn after every entry, so `game.entities` lists a scene's entries first.
- **New exports**: `PrefabChildJson`, `ChildOverridesJson`, `PrefabInstanceJson`, `prefabChildHierarchy`, `prefabChildrenOf`, `resolvePrefabChildren` and `prefabInstanceRoot`.
- **`validate_project`** reports `invalid-prefab-child` (an error) and `duplicate-child-name` (a warning), and checks a prefab's children with the nesting findings of a scene's.
- **`@waica/archetype-third-person`'s skeleton prefab** holds the sword, so every skeleton holds one; the demo scene drops the Gate's three sword entries and gilds its blade with a child override. A project created earlier keeps its own files.

## Migrating to 0.31.0: animation blending

The `Animator` mixes its clips (issue #205, ADR 0033). Every scene file loads as it did, the Clip Target contract and the `StateMachine` are unchanged, and a single clip played from the start poses exactly as before; what changes:

- **Fades leave from the current weight.** The Animator schedules its own fades instead of three's `crossFadeTo`: a fade moves the entering clip from its current weight to 1 and every other sounding clip from its current weight to 0. A fade interrupted by another `play` no longer jumps the leaving clip back to full weight, so a pose in the middle of an interrupted fade differs from 0.30; a project test that pinned such a pose re-pins it.
- **A clip asked for again continues.** `play(name)` on a clip that is still fading out continues from its time and rises from its weight instead of restarting at 0; a silent clip and a finished one-shot still restart.
- **`clips.<name>.fade`** (new) is the fade into that clip in seconds, in place of `fade`; `0` cuts into it.
- **`blends`** (new) are 1D blends, virtual clips mixing the file's clips by a named parameter: `{ <Name>: { param, points: [{ clip, at }], smoothing } }`. A state plays one with `clip: "<Name>"`. `setParam(name, value)` (new) aims the parameter.
- **The Runtime Snapshot's Animator** adds `weights` (each glb clip's effective weight above 0) and `params` (the smoothed values); with a blend playing, `current` is the blend's name and `time` its phase in seconds.
- **`authoringDefaults`** of the `Animator` gains `blends: {}`, so a test pinning its defaults adds it.
- **`Animator.previewStep(dt)`** (new) advances the parameters, the fades and the mixer of one Animator while `game.simulate` is false, and does nothing while it is true: the editor previews a blend with it, and `Animator.previewReset()` (new) ends the preview as a freshly built stage starts. `DEFAULT_BLEND_SMOOTHING` (0.15) is exported.
- **The `character` and `enemy` roles write `speed`**, the planar speed of their body, to a beside Animator every step (`setParam`); an Animator with no blend reading it plays as before.
- **`@waica/archetype-third-person`'s Player** plays a `Locomotion` blend (`Idle`@0, `Walking_A`@6, `Running_A`@10 by `speed`, smoothing 0.15) in idle, walk and run, and fades into its attack and dodge over 0.05 s and its death over 0.3 s. A project created earlier keeps its own `src/characters/player.character.json` and plays as before; copy the Animator's `blends` and `clips` and the three states' `clip` from the new prefab to take it.
- **`validate_project`** accepts a blend's name wherever an Animator clip name goes (`initialClip`, a `clips` key, a state's `clip`), warns `clip-end-on-looping-clip` for a state leaving a blend on `clip:end`, extends `missing-clip` to blend points, and adds the errors `invalid-clip-fade`, `invalid-blend`, `blend-name-collides-with-clip` and `blend-thresholds-not-increasing` (two points at one threshold, once sorted by `at` as the runtime sorts them; an `at` only has to be finite) and the warnings `blend-point-one-shot`, `blend-points-out-of-order` (points written out of `at` order, which play the same) and `blend-clip-override-ignored` (a blend's `clips` entry sets more than its `fade`).

## Migrating to 0.29.1: checkpoint banners on the walls

A fix release for the third-person demo, whose checkpoint banners stood free in the yard: KayKit's banner is single-sided and modelled to hang on a wall, so it floated and vanished from behind. Every existing scene file loads as it did; what changes:

- **`Checkpoint.spawnOffset`** (new, a `vector3`, default `[0, 0, 0]`: unchanged) moves where the player respawns from the checkpoint's position. In a 3D scene it is in the entity's local frame, turned and scaled with it like a `Collider`'s `offset`; in 2D it is in world units whatever the node's scale or rotation (a body's offset mirrors with its entity, ADR 0062; this one is no body and does not). `validate_project` reports a `spawnOffset` that is not three finite numbers as `invalid-checkpoint-param`.
- **`@waica/archetype-third-person`'s `objects/checkpoint` prefab is a wall banner.** Its origin goes 0.35 inside a wall's inner face (the cloth's back then lies flush on it), turned so its local +z faces away from the wall. Its sensor `Collider` moves to `offset: [0, 1.5, 1.35]` (same 2 × 3 × 2 size) and its `Checkpoint` gets `spawnOffset: [0, 0, 1.35]`, so the sensor starts at the wall's face and the player respawns standing on the floor 1 in front of it. A project created earlier keeps its own `src/objects/checkpoint.object.json` and behaves as before; one that takes the new prefab should hang its checkpoints on walls. The demo's checkpoints are now `Checkpoint West` at `(-9.85, 0, 4)` turned `[0, 90, 0]` and `Checkpoint East` at `(9.85, 0, 4)` turned `[0, -90, 0]`.

## Migrating to 0.29.0: third-person archetype

The release adds `@waica/archetype-third-person` (issue #181, ADR 0031) and the engine and behavior pieces it needs. Every existing scene file loads as it did; what changes:

- **`examples/smoke-3d` is gone**, and with it `pnpm dev:3d`: `pnpm dev:third-person` runs `examples/third-person`, a synced copy of the new archetype's demo (a dungeon courtyard with KayKit's CC0 Knight and Skeleton Warriors). The browser e2e's 3D legs run on that demo.
- **`MeleeAttack`, `Patrol` and `Chaser` run in both spaces** (they no longer declare `space: '2d'`). In 2D they behave exactly as before. In 3D: `MeleeAttack.strike()` takes no facing and hits every collider in a `range` × `height` × `width` box in front of the attacker's yaw, centred on the attacker's `Collider` (`height` is new, default 2) whose layer the attacker's Collider mask names, pushing each body it hurts away at `knockbackSpeed` (new, default 8) for 0.15 s; `Patrol` paces x (`horizontal`) or z (`vertical`) and `Chaser` walks straight at the player on xz, both through a kinematic `RigidBody`'s desired velocity; a `Patrol` blocked short of its rail's end turns around there. `validate_project` no longer reports them as a `component-space-mismatch` in a 3D scene, and reports one without a `Collider` and a kinematic `RigidBody` there as `mover-without-body`.
- **The perspective camera may `follow` an entity**: the block's orbit fields (`distance`, `minDistance`, `maxDistance`, `yaw`, `pitch`, `minPitch`, `maxPitch`, `lookHeight`, `sensitivity`, `orbitSpeed`, `invertY` and the four `orbit…Action` names) make it the Orbit Camera. A block that named `follow` was an error; it is now accepted, and `validate_project` reports an unknown target, inverted ranges and a pitch outside (-89, 89), and warns about an initial `distance` or `pitch` outside its range (the camera clamps it).
- **`Mouse:Left` and `Mouse:Right` bind Actions** beside keys and `Gamepad:` codes; an unknown `Mouse:` code is warned once. Touch and pen pointers never press them. `game.input.mouseMovement()` and `game.input.wheelDelta()` report the step's locked movement and wheel; the wheel's page scroll is prevented only over the canvas of a scene whose orbit camera plays (the `preventsWheelScroll` Input option), so other games keep the page scrolling as before. `requestPointerLock()` and `pointerLocked` reach the Pointer Lock API; a click that asks for a lock the browser refuses reaches its Action as any click. The Runtime Bridge and `control_runtime` gain `look { dx, dy }` (capability `'look'`).
- **`--waica-unit` is per Anchored Piece in a perspective scene**: each piece's host carries the unit at its own anchor's depth (a piece twice as far is half as wide), over the layer's unit at the world origin. Orthographic scenes are unchanged.
- **Camera shake moves a perspective camera** along its right and up axes, scaled so the image moves as far as the same shake in 2D; the Runtime Snapshot reports the shake offset in a 3D scene too (it reported zero).
- **`CharacterMotor`** gains `relativeTo` (`'world'` by default: unchanged), `runAction`/`runSpeed`, `dodgeAction`/`dodgeSpeed`/`dodgeDuration`/`dodgeCooldown`, `attackAction` and `halt()`, and a knockback that reaches it mid-roll is ignored; the `character` role gains `run`, `attack`, `roll` and `die`, entered only when those Actions are bound (and, for `attack`, beside a `MeleeAttack`; for `die`, on a Health death). `Health.guard(seconds)` opens an invulnerability window without the blink. `Respawnable.setSpawn(point)` moves its respawn point, and `respawn()` halts a `CharacterMotor` too. New: `Checkpoint`, the `enemy` role (`ENEMY_ROLE`), `knockBackFrom`, `drive3d`, `isPlayer`.
- **The Runtime Snapshot shows a 3D hit's push and the death sequence**: a `Health`'s state adds `knockback: { x, z, until }` while a push is pending (absent otherwise, so 2D snapshots read as before), and a `Respawnable` beside the `character` role reports `respawnPhase` (`'pose'`, `'fade-out'` or `null`) and `fadeOutSince`.
- **`game.query.area` in 3D** takes `colliders: 'all'` (solid colliders too; sensors only by default) and a box `yaw` in degrees. `Animator.clipProgress` reports how far the playing clip is.

## Migrating to 0.28.0: 3D editor

The editor edits 3D scenes (issue #173, ADR 0030). Scene files and game code are untouched; three engine seams become public, all additive:

- **`raycastPick(camera, at, entities, extra?)`** is exported with its types (`PickTarget`, `PickedTarget`, `RaycastPick`, `ViewportFraction`). It is the raycast the Pointer uses in a 3D scene: every live Model root and the optional `extra` targets (`{ object, entity }`, where `entity` is an `Entity` or `'camera'`, tested whatever their layers), nearest hit first, with the ground plane y = 0 as the fallback point. `Pointer` behaves as before.
- **`glbClipNames(bytes)`** returns a glb's animation clip names in file order (an unnamed clip is `animation_<index>`, as three names it), `[]` with none, and `null` for bytes that are not a glb or a JSON chunk that does not parse. It reads only the header and the JSON chunk, with no Node or DOM API beyond `TextDecoder`.
- **`CameraRig.setViewCamera(camera | null)` and `CameraRig.sceneCamera`.** A host can draw a 3D scene through a camera of its own: while one is set, `game.camera` returns it, so the frame, the Pointer and `game.worldToScreen` follow it; `sceneCamera` keeps returning the camera the scene JSON places, and `setSceneCamera` keeps updating it. A 2D scene ignores the call with one warning. A game never sets one; the editor sets it only in edit mode, where its Game does not simulate.

## Migrating to 0.27.0: 3D animation

A glTF's clips play (issue #166, ADR 0029): a `Model` keeps its `handle`, an `Animator` beside it plays the clips, a `StateMachine` drives either kind of Clip Target through one seam, and a 3D character turns to face its walk. Every 2D scene file loads as it did; the seam is additive, one type changes (`TriggerEnv.clipFinished`) and two behaviours change (`play` restarts a finished clip, a `CharacterMotor` turns by default):

- **The state machine plays through the Clip Target.** `StateMachine` no longer names `AnimatedSprite`: it plays each state's clip through the first sibling that satisfies `isClipTarget` (`{ current, clipNames, clipFinished, clipsPending?, play(name), setFlipX? }`), which is the `AnimatedSprite` in a 2D scene and the `Animator` in a 3D one. A project component that plays clips can be that target by exposing the same members. A target whose clips are pending (`clipsPending`: an Animator whose glb is still loading) is asked anyway and remembers the request; a sprite with no clips is not pending and still warns about its states. A mirrored directional clip on a target without `setFlipX` plays unmirrored and warns once per state.
- **`TriggerEnv.clipFinished`.** Code that builds a `TriggerEnv` for `evaluateTrigger` or `nextTransition` (tests of role graphs, mostly) adds `clipFinished: false`; the new `clip:end` trigger reads it.
- **`play(current)` restarts a finished clip.** `AnimatedSprite.play(name)` is still a no-op for the clip that is running, but once a `loop: false` clip has ended, playing it again restarts it from frame 0 (and clears `clipFinished`). A project that re-entered a state to keep holding a one-shot's last frame now sees the clip replay; keep the entity in its state instead.
- **A `CharacterMotor` turns by default.** `turnSpeed` (degrees per second, default 540) turns the entity's yaw toward where it walks; set `turnSpeed: 0` to snap, and keep the yaw out of your own code's hands or they will fight. The kinematic body is unaffected.

## Migrating to 0.26.0: 3D scenes

A scene can declare a 3D space (issue #154, ADR 0027). Nothing about a 2D scene changes — every existing scene file loads as it did — but a few types and one build setting do:

- **`game.camera` is a union.** It is `THREE.OrthographicCamera | THREE.PerspectiveCamera`: the orthographic one in every 2D scene, a perspective one in a 3D scene. Code that read `game.camera.left/right/top/bottom` narrows first (`camera instanceof THREE.OrthographicCamera`, or `isPerspectiveCamera(camera)`), or goes through `game.worldToScreen(point)`. `game.view` and `setViewHeight()` are the orthographic zoom: under a perspective camera they change nothing.
- **`SceneCameraJson` is a union.** The existing block (optionally `kind: 'orthographic'`) or `{ kind: 'perspective', position?, target?, fov?, near?, far? }`. `resolveSceneCamera` keeps returning the orthographic block with no `kind`; a perspective block gets its own defaults. A scene's camera must match its space (`validate_project` reports a mismatch).
- **Scene entities take 3-number positions.** `position` is `[x, y]` (z = 0, as before) or `[x, y, z]`, and an entity may declare `rotation: [x, y, z]` in degrees (Euler order XYZ) and `scale: [x, y, z]`. In a 2D scene `z` is still only draw order.
- **`ArchetypeArt.kind` and the editor's art `kind` gain `'model'`** (`.glb` and `.gltf`), and `ParamSpec.kind` gains `'model'` and `'vector3'`. Code that switches over these kinds handles the new member.
- **Components declare their space on the class (issue #159).** `Component` has an optional `static space: 'both' | '2d' | '3d'`, and `TWO_D_COMPONENTS` and `THREE_D_COMPONENTS` are no longer exported: `componentSpaceOf(Class)` and `componentSpaceMismatch(space, Class)` read the marker. The behaviors of `@waica/behaviors` that read or move x/y as the orthographic plane, or need a 2D sibling to work (the motors, `Chaser`, `Hazard`, `MeleeAttack`, `Interactable`, `Patrol`, `ClickToMove`, and the particle cues `DamagePuff`, `DustPuffs`, `DustTrail` and `SwingSparks`, which need a `ParticleEmitter`) are tagged `'2d'`, so a project that put one in a 3D scene now gets `component-space-mismatch` from `validate_project` where it used to validate clean. A project-owned component opts in with its own `static space`. 3D scenes also simulate (ADR 0028): the engine and the CLI depend on `@dimforge/rapier3d-deterministic-compat`, loaded only by a 3D scene, and a project's bundle gets one extra async chunk for it. `game.query`'s 2D forms throw in a 3D scene.
- **`Pointer.injectClick(x, y)` may return `null`.** In a 3D scene `x` and `y` are canvas pixels and a ray that meets neither a model nor the ground yields no pick; in a 2D scene it still always returns one.
- **One three.** `GLTFLoader` and `SkeletonUtils` import the bare `'three'`, the engine draws with `'three/webgpu'`. Every bundler of a project that uses `Model` (or any three addon) aliases the bare specifier to the WebGPU build, and only it:

  ```ts
  // vite.config.ts
  export default defineConfig({
    resolve: { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  })
  ```

  `three/webgpu`, `three/tsl` and `three/addons/*` are left alone. Projects created by `create_project` after this release carry the alias; an earlier project adds it by hand. The same alias goes in a project's Vitest config if its tests import plain `'three'`.

## Hitbox Collision Layers and Masks

Every `Hitbox` belongs to one named Collision Layer and declares the other layers in which it is interested through a Collision Mask:

```ts
import { Hitbox } from '@waica/engine'

entity.add(Hitbox, {
  layer: 'projectile',
  collidesWith: ['enemy'],
})
```

A layer must match `^[a-z][a-z0-9-]*$`. Layer names form an open, project-owned vocabulary; matching is exact and case-sensitive. `"*"` is valid only in a mask and matches every valid layer. An empty mask means no outgoing interest. Invalid layers cannot be targeted, and invalid or non-string mask entries are ignored without runtime coercion or warnings.

A pair reaches exact overlap testing when either side's mask names the other side's layer. After an overlap, only an interested side receives `onCollide`; a one-way projectile mask therefore does not notify its target. Omitted fields retain the compatibility defaults `layer: 'default'` and `collidesWith: ['*']`, so two unconfigured Hitboxes still notify both sides.

Layers and masks are read while the collision-pair snapshot is consumed. A component can change them during `onUpdate` or one callback and affect later pairs in that Simulation Step. Pair order remains the original lexicographic Entity order, component callbacks remain in insertion order, and destroyed entities are still skipped between sides.

### Shipped taxonomy and migration

Waica's shipped prefabs use this directional policy:

| Hitbox owner | `layer` | `collidesWith` |
| --- | --- | --- |
| Player | `player` | `['*']` |
| Slime, blob, or orc / `Hazard` | `enemy` | `['player']` |
| Coin, potion, or crate / `Collectible` | `collectible` | `['player']` |
| Overlap `SceneTransition` | `scene-transition` | `['player']` |
| Platformer example bullet / `Projectile` | `projectile` | `['enemy']` |
| Platformer turret cannonball / `Projectile` | `projectile` | `['player']` |

`Collectible`, `Hazard`, overlap `SceneTransition`, and `Projectile` trust those masks and no longer recheck the other Entity's role inside `onCollide`. Existing external projects using any of these handlers must explicitly migrate their sibling Hitboxes before relying on the new behavior. The defaults preserve engine-level callback delivery, but a wildcard-backed migrated handler can act on unintended default-layer entities.

1. Assign `player` / `['*']` to player Hitboxes.
2. Assign the relevant row above to each shipped handler carrier, or choose equivalent project-owned names.
3. Run MCP `validate_project`; malformed values are errors and duplicate mask entries are warnings.
4. Keep `trigger: 'interact'` Scene Transitions unchanged—their Hitbox mask is relevant only to overlap mode.

The editor and MCP author explicit categories for newly generated player/enemy identities. NPCs, custom or identity-less characters, generic objects, and existing external project files are not inferred or rewritten. `public/waica.params.json` may override either field with the same exact values, including a `string[]` mask.

## One-way Solids and slopes (2D)

A 2D scene's movers collide with `Solid`s through `resolveSolidAxis`, one axis at a time (ADR 0036):

- **One-way Solids.** `oneWay: true` makes a Solid of any shape stop only a downward move along y that starts outside it: a body lands on its top, passes through it moving up or sideways, and falls out of it when it starts inside. A physical ray stops at it only going down (`dy < 0`) through a face whose outward normal points up. A Tilemap's `oneWayTiles` are One-way Solids cell by cell. The Navigation Grid walks through it but never steps down into it from outside it (ADR 0059).
- **`passThrough`.** A `resolveSolidAxis` move, and every helper below, ignores the Solids in this set: a drop through one-way platforms.
- **`walkSolidSlopes({ entity, previous, body, maxSlope, grounded, passThrough, solids })`** moves a walker along x (its x already at the target). A surface no steeper than `maxSlope` degrees does not stop it: steepness is judged by lifting the walker `tan(maxSlope)` over a fixed 1/32 run, so it never depends on speed. A grounded walker is lifted over the slope by `slopeRise` of its remaining run, and steps onto a one-way Solid it walks into within that rise; an airborne one stays flush against the slope. It returns whether a wall, or a steeper surface, stopped it. It reads the scene's Solids once per walk, or none when `solids` gives them.
- **`snapToSolidGround({ entity, body, distance, passThrough, onContact })`** moves a body down onto ground at most `distance` below, or leaves it where it was, and returns whether it found ground; `onContact` receives each Solid it comes to rest on.
- **`solidsUnderfoot({ entity, body, passThrough })`** names the nearest Solids right under a body's feet, empty in the air.
- **`slopeRise(run, maxSlope)`** is how far a walkable surface rises over a run, judged over at least the 1/32 probe; `maxSlope` is clamped to 0 to 89 and anything not a number walks no slope.
- **`solidFooting(body, solids)`** reads what a body resting on Solids stands on: `slopes`, the rise over run of every up-facing Solid edge through its lowest vertices; `onCorner`, whether a Solid's corner holds its underside up; and `overhangs`, whether a lowest vertex rests on nothing. **`solidsOverlapping(body, solids)`** lists the Solids a body is inside.
- Every helper takes `solids`, the Solids its moves move among (the scene's, without the walker's own); absent, it reads them from the scene. A mover that makes several moves a step reads them once, with `nearSolids` around all of them, and passes them on.

`PlatformerMotor` (`@waica/behaviors`) walks x with `walkSolidSlopes` while grounded and not rising, resolves y, and then snaps down by `slopeRise` of the run while it still walks, so walking down a slope never leaves the ground. Its hitbox is a box, and turns into a Pointed Underside while it stands on a Walkable Slope that is not level, so its feet are on the surface under its center; off the slope, the box comes back where it fits (ADR 0059). A surface steeper than `maxSlope` that alone holds it up slides it down, not grounded. `dropThrough()` starts a drop when every Solid under its feet is one-way, spending the jump press; the dropped Solids are ignored until its feet are below their bottom or back above their top, or it lands.

## Solids near a mover (2D)

`nearSolids(entity, bounds)` returns the Solids `entity` can touch inside `bounds` (`{ left, right, top, bottom }`, Logical Coordinates), its own left out, in the order `sceneSolids` lists them. It may hold a few that touch nothing in there and never misses one that does. It reads an index the Game keeps, so its cost depends on how many Solids stand near, not on how many the scene has (ADR 0065). A mover of your own passes them to the solver:

```ts
import { nearSolids, resolveSolidAxis, type CollisionBody, type Entity } from '@waica/engine'

declare const entity: Entity
declare const body: () => CollisionBody

// Everywhere this step's moves can take the body.
const { x, y } = entity.position
const solids = nearSolids(entity, { left: x - 2, right: x + 2, top: y + 2, bottom: y - 2 })
const previous = x
entity.position.x += 0.1
resolveSolidAxis({ entity, axis: 'x', previous, body, solids })
```

The index is never out of date: a write to `entity.position` or to a Solid's fields, a spawn, a destroy, a turn, a parent's move, a Tilemap edit or a new scene shows on the very next read, in the middle of a step too. A game does nothing for it, within these limits:

- **`entity.components.push(solid)` is not noticed**, and such a Solid may stop nothing. Use `entity.add(Solid, props)`. Taking a component out with `splice` is noticed.
- **A `SolidSource` of your own is walked on every read**, since nothing tells when its list changes: each of its Solids has its bounds compared, and only the near ones reach the solver. So is each polygon `Solid`, whose `points` may be edited in place. With hundreds of rectangles, prefer a `Solid` per entity or a `Tilemap`, which cost nothing from afar.
- **Bounds that are not finite, or far larger than the scene's Solids**, read every Solid.

## Moving Solids (2D)

A Solid moved with `moveSolid(solid, dx, dy)` moves its entity along x, then along y, and after each axis move (ADR 0042):

- **Carries** each body that stood on it before the move (clear of it, and touching it from just above its feet) by the same displacement, stopped by every other Solid.
- **Pushes** each body it moved into from outside it along the move, by the least distance that clears it, stopped by every other Solid.
- **Squashes** a pushed body another Solid stops before it is clear: the body stays there, inside the moved Solid, and the call returns its entity.
- **Leaves alone** a body already inside it when the move starts, and one passing through it.

A one-way Solid carries what stands on it and, rising, lifts what it moves into from above onto its top; sideways and down it pushes nothing, and it squashes nothing. The bodies are the components that implement `getSolidRider()` (`SolidRiderProvider`), returning the `{ entity, body, passThrough }` the solver's helpers take, or null to sit a move out; `PlatformerMotor` does, with its drop-through set as `passThrough`. 3D has no counterpart: `CharacterMotor` does not ride.

## Mirrored bodies (2D)

A 2D entity is mirrored while its world x scale is negative (the platformer motor's turn, `Chaser`, `Patrol`, `Projectile`, a child of a mirrored parent) or its Clip Target draws flipped (a directional clip's `flip` fallback), but not both, as the two cancel where it draws (ADR 0062). `isMirrored(entity)` reads it. While it is, its `Hitbox`, `Solid` and `DynamicBody` mirror across its origin the way its art does, along the screen's x axis: they read their `offsetX` negated and each polygon point `[x, y]` as `[-x, y]`; `offsetY`, the size and the shape stay. An offset is authored on the side the unmirrored art faces:

```json
{ "name": "Sword", "parent": "Hero", "position": [0.5, 0.2], "components": [
  { "type": "Hitbox", "props": { "layer": "sword", "collidesWith": ["enemy"], "width": 0.4, "height": 0.2, "offsetX": 0.3 } }
] },
{ "name": "Ramp-2", "prefab": "tiles/ramp", "position": [20, -2], "scale": [-1, 1, 1] }
```

The sword's box stands at the hero's `x + 0.8` facing east and `x - 0.8` facing west; the second ramp rises to the left, as it is drawn. `collisionBody(component)` returns a body where it stands now, as trigger dispatch, the Spatial Query, the Solid solver, the Navigation Grid, a 2D `Chaser` and `MeleeAttack`'s 2D swing read it; `mirroredLayout(layout, projection)` is the mirror itself. A body a mirror leaves as it is, centered on its entity, never reads the mirror.

- **An isometric scene.** A mirror along the screen's x axis swaps the logical axes there: a body's offsets swap, its width and height swap, and it reads each polygon point `[x, y]` as `[y, x]`. A Hitbox at `offsetX: 0.5, offsetY: -0.5`, one unit east of its character on screen, reads at `(-0.5, 0.5)`, one unit west, when it turns. A centered body reads the same only when it is square.
- **A Tilemap's Solids.** They stay on its grid, unmirrored, in the cells `cellAt` and `cellBounds` name, and so does what it draws: a Tilemap ignores its entity's scale and rotation (ADR 0064).
- **A turn is not a move.** The body crosses its entity's origin at once. A root Solid carries and pushes nothing as it turns, and a body it now overlaps falls out of it. A child's Solid moves through `moveSolid` by its child's move plus its offset's turn, carrying and pushing the whole way. A `DynamicBody` turned into a Solid comes out of it on its next update; a 2D `Chaser` turned into one can move through it.
- **The editor.** A collision box on a mirrored entity is drawn mirrored, through the scene's projection, and a drag writes back the authored offsets, size and points.

## Collision broadphase

The Game uses fresh internal uniform grids to accelerate automatic Hitbox dispatch, Hitbox-backed `area`/`point` queries, and Solid-backed `ray` queries. Hitboxes and Solids stay in separate domains. `nearest`, Pointer picking, navigation, and unrelated scans remain linear or otherwise unchanged. 2D movement reads its Solids from an index of its own, kept up to date instead of built afresh: see [Solids near a mover](#solids-near-a-mover-2d).

The grid changes candidate discovery only: existing exact geometry is still authoritative. Each operation observes candidates alive at its start, preserves Entity or Solid source order and tie behavior, and recomputes after scene swaps, spawns, movement, shape edits, or Tilemap-derived Solid changes. Oversized bodies and query regions fall back conservatively, so they may cost more but cannot lose results. Grid sizing, occupancy limits, indices, and rebuild controls are deliberately package-internal and have no public tuning API.

## Logical spatial queries

Every `Game` owns one stable `game.query` service. Queries use logical XY coordinates, including in isometric scenes, and return typed live engine objects:

```ts
import { Component, type CollisionBody, type Entity, type Game } from '@waica/engine'

declare const game: Game
declare const player: Entity

class Faction extends Component {
  name = 'neutral'
}

const search: CollisionBody = { x: 0, y: 0, width: 8, height: 6 }
const nearby = game.query.area(search, {
  with: [Faction] as const,
  exclude: player,
  where: (entity) => entity.get(Faction).name !== 'friendly',
})

// `with` makes this non-optional at compile time.
nearby[0]?.get(Faction).name
```

| Method | Spatial domain | Result |
| --- | --- | --- |
| `area(body, filter?)` | Hitbox collision outlines | All overlapping Hitbox owners |
| `point(x, y, filter?)` | Hitbox collision outlines | All strict point containers |
| `nearest(x, y, filter?)` | Entity logical transforms | The nearest Entity or `null` |
| `ray(x, y, dx, dy, maxDistance, filter?)` | Direct and source-derived Solids | The first `RayHit` or `null` |
| `Pointer` picking | Sprite visuals in projected/render space | The front-most visual owner |

Every filter can require all classes in `with`, reject any class in `without`, exclude one Entity, a readonly Entity array, or a `ReadonlySet` by identity, and apply a final `where` predicate. `nearest` also accepts inclusive `maxDistance` and passes `{ distance }` to `where`. Filters compose conjunctively. Ray filters apply to each Solid's owner; for example, a generated Tilemap Solid can match `with: [Tilemap]`, but only an owner with a direct Solid matches `with: [Solid]`.

Calls eagerly snapshot candidates that are alive at call start. Results preserve scene/source order, and ties keep the first candidate. Later spawns do not enter a result and later destruction does not remove it. Returned Entity, Component, and Solid references remain live; a `RayHit`'s distance, point, and normal are detached query-time values.

Invalid inputs fail closed without throwing: invalid `area` bodies and non-finite point coordinates return `[]`; invalid nearest coordinates or radii return `null`; and ray returns `null` for non-finite values, a zero direction, or a negative distance. Nearest permits positive `Infinity`; ray distance must be finite and may be zero. Zero-area candidate geometry never matches.

Area and point intentionally use the collision system's polygonally approximated circle/ellipse outline. Ray queries intersect circle-shaped Solids as analytic ellipses and return their exact outward unit normal. Collision Layers and Masks never filter `area` or `point`; use a query filter when category-like eligibility is needed.

## CPU particle emitters

`ParticleEmitter` is the authorable 2D particle component. It simulates a fixed-capacity CPU batch in fixed-step time and renders the whole effect with one mesh, one geometry, and one material. Its complete authoring surface and defaults are:

| Props | Defaults |
| --- | --- |
| continuous | `rate: 0`, `emitting: true` |
| lifetime and spawn | `lifetime: 1`, `positionSpread: [0, 0]` |
| motion | `velocity: [0, 0]`, `velocitySpread: [0, 0]`, `gravity: [0, 0]` |
| coordinates and random stream | `space: 'world'`, `seed: 1` |
| storage | `capacity: 256`, `overflow: 'recycle-oldest'` |
| ownership | `destroyMode: 'clear'` |
| quad | `width: 1`, `height: 1`, `startScale: 1`, `endScale: 1` |
| tint | `startColor: 0xffffff`, `endColor: 0xffffff`, `startAlpha: 1`, `endAlpha: 0` |
| material | `texture: ''`, `pixelArt: false`, `blend: 'normal'`, `emissive: false` |
| draw band | `layer: 0` |

```ts
import { ParticleEmitter } from '@waica/engine'

const smoke = entity.add(ParticleEmitter, {
  rate: 12,
  lifetime: 0.8,
  positionSpread: [0.4, 0.1],
  velocity: [0, 2],
  velocitySpread: [0.5, 0.5],
  gravity: [0, -3],
  startColor: 0xffffff,
  endColor: 0x777777,
  startAlpha: 0.8,
  endAlpha: 0,
  texture: 'art/smoke.png',
  blend: 'additive',
  capacity: 256,
})
smoke.emit(20) // deterministic burst; returns the accepted count
```

A seeded Mulberry32 stream makes equivalent runs deterministic; `emit(count)` uses the same stream as continuous `rate` emission. `overflow: 'recycle-oldest'` (the default) replaces the oldest live particles at capacity, while `'drop-new'` rejects new ones without sampling. Resizing `capacity` clears the batch but does not reset the stream; changing `seed` or remounting does.

`space: 'world'` snapshots the entity's logical origin at spawn, while `'local'` keeps live particles attached to it. Logical simulation is projection-independent: orthographic and isometric scenes only change render projection. In `sort: 'y'` scenes every live particle contributes its own global depth entry alongside Sprites, AnimatedSprites, and draining batches; equal-Y ties preserve spawn order.

Textures use the Game's shared `AssetLoader`; `pixelArt` chooses nearest filtering or, off, the same linear filtering with mipmaps as a `Sprite`'s, and `blend` selects normal or additive blending. All three are reactive authoring props. A failed or empty texture falls back to the flat colored quad. Batching keeps one draw submission but does not promise order-independent or globally exact alpha composition between meshes. `destroyMode: 'clear'` removes the batch with its owner; `'drain'` transfers it to scene scope, stops emission, and simulates it until empty. Scene unload and `game.dispose()` always clear drains.

The three 2D archetypes ship authored effects built on this component. In each case the emitter holds the look, and a small cue component from `@waica/behaviors` decides when it emits:

| Cue | What it does | Archetype |
| --- | --- | --- |
| `SwingSparks` | Bursts `count` particles when the sibling `StateMachine` enters `state`. | isometric (player sword sparks) |
| `DamagePuff` | Moves its entity to whatever `Health` reports on the `damage` event and bursts there. | isometric (`objects/hurt-smoke`) |
| `DustPuffs` | Puffs on a ground takeoff into `jump` and bursts on any grounded exit from `jump` or `fall`. | platformer (player dust) |
| `DustTrail` | Turns `emitting` on only while the machine is in `state`. | topdown (player walking dust) |

The cues that hook a `StateMachine` must come after it and after the `ParticleEmitter` in the component list. The isometric demo also places plain emitter objects: `objects/wind` in the meadow and `objects/cave-dust` in the cave.

`active`, `capacity`, and `emitting` are the only fields exposed by Runtime Snapshot. Particle arrays remain private. This first CPU implementation is intended for bounded 2D effects, not collision, per-particle scripting, GPU simulation, trails, rotation, or sub-emitters.

### Particles in 3D scenes

`ParticleEmitter3D` emits short-lived particles in a 3D scene: flat images that always face the camera, drawn in one batch per emitter on WebGPU and WebGL2. Its fields have the names, defaults and rules of the 2D emitter's, and `emit(count)`, the seed, both overflows, both ways of ending and the Runtime Snapshot fields work alike. What differs:

| Props | Defaults |
| --- | --- |
| spawn | `positionSpread: [0, 0, 0]` |
| motion | `velocity: [0, 0, 0]`, `velocitySpread: [0, 0, 0]`, `gravity: [0, 0, 0]` |
| color | `intensity: 1`, which 2D does not have |
| not carried over | `layer`, `pixelArt` and `emissive`, which only mean something in 2D |

```ts
import { ParticleEmitter3D } from '@waica/engine'

const flame = torch.add(ParticleEmitter3D, {
  rate: 40,
  lifetime: 0.6,
  positionSpread: [0.1, 0, 0.1],
  velocity: [0, 1.5, 0],
  velocitySpread: [0.3, 0.4, 0.3],
  width: 0.4,
  height: 0.4,
  endScale: 0,
  startColor: 0xffaa33,
  endColor: 0xff2200,
  blend: 'additive',
})
```

- **World axes.** The vectors are along the world's axes: turning or scaling the entity, or the parent it hangs from, never changes the direction or the length of `velocity`, `gravity` or the spreads. Particles come out of where the entity stands in the world, so turning or scaling a parent can still move a child placed away from it, such as a torch in a hand, and the emission point with it.
- **Spread.** With every spread at its default of 0, all the particles come out of one point and move together. Set one to give the effect volume.
- **Drawing.** Solid objects in front hide the particles. They are not lit, cast no shadow and receive none. With `blend: 'normal'` an emitter draws its particles from back to front; with `'additive'` the order changes nothing, so it is not computed. They are drawn where the last Simulation Step left them, or on their way there in a game that [draws between two steps](#drawing-between-two-steps).
- **Color.** A tint shows as it does on the 2D emitter: without a texture, a middle tone comes out lighter than its hex (`0x808080` looks like `0xbcbcbc`).
- **Brighter than white.** `intensity` multiplies the color, not the alpha, of the particles emitted from then on, with either `blend`. It goes from 0 to 100: a value outside is clamped, because a much greater one overflows the frame. In a scene with `render.post.hdr` and `bloom` ([Lighting and Post Effects](#lighting-and-post-effects)), a particle brighter than white glows: try 4 for a spark. Without `hdr`, white is the brightest a particle shows.
- **In the editor.** In edit mode the 3D viewport plays the particles of the selected entity, not those of its children. A value changed in the inspector shows in the particles that come out after it. With `rate` at 0, as in an emitter that only bursts, it shows nothing.
- **Known limits.** Two emitters that overlap, or an emitter and another transparent object, are ordered as whole objects, so one may draw over the other wrongly. Ordering and writing the particles is CPU work on every frame, close to proportional to the live ones. An emitter that is full with `overflow: 'recycle-oldest'` also looks through all its particles for each one it replaces: with a `capacity` of thousands, prefer `'drop-new'`. The inspector edits the three-axis fields of one entity at a time, not of a multi-selection.

## Sprite Batches

`Sprite` and `AnimatedSprite` are drawn through **Sprite Batches** by default (ADR 0024). Every frame, after y-sort, the engine orders everything it draws exactly as three would without batching — layer bands, then y-sort, then spawn order, with particle batches, tilemaps and any other mesh in between — and each run of consecutive sprites that share a batch key becomes one instanced draw call. The key is the art and how it is sampled: the texture (an `AnimatedSprite`'s current sheet), `pixelArt` and `shape`. Each sprite is one instance carrying its own placement, color, frame and flip, so tinting, resizing, re-anchoring or animating a sprite never creates a material, and what is drawn in front of what never changes.

- **On by default.** A scene without a `render` block, or with `render.batch: true`, batches. Nothing to configure: sprites of one texture in a row draw in one call, a sprite of other art (or a particle batch, a tilemap) in between starts a new run.
- **Culling and Group order kept.** A sprite outside the camera is skipped for the frame, as three culls a sprite's own mesh, and an off-camera renderable never splits a run. A run hangs under a Group with its sprites' Group `renderOrder`, so `entity.node.renderOrder` orders batched sprites exactly as it orders their meshes without batching.
- **Shared art.** All live sprites of one key share one material and one texture, scene-scoped: released with the scene at `unloadScene()` and `game.dispose()`, and a while after it when another scene replaces it (next point). What draws an image on a mesh of its own shows the texture of that image's rectangle batch too, so it is uploaded once per `pixelArt` whoever shows it: a sprite with batching off, a Tilemap's floor, a `ParticleEmitter`, a `ParticleEmitter3D`. A texture that only those showed is freed when the last of them is gone; one that batched sprites also drew stays until its scene ends. An `AnimatedSprite` keeps every sheet it has for as long as it lives, whichever it shows. A batched `Sprite` with `shape: 'circle'` and a texture has a key of its own, and uploads it apart. A key that `game.assets.prepare()` readied keeps its material, its uploaded texture and its compiled shader across scenes, until `game.assets.release()` or `game.dispose()`. A sprite whose texture fails moves alone to the untextured entry of its shape and keeps showing its `color`.
- **A scene that replaces another.** When `loadScene` or `loadSceneByName` loads a scene over the live one, a restart included, what both show is neither uploaded nor compiled again: the images and the materials of `Sprite`, `AnimatedSprite`, `Tilemap`, `ParticleEmitter` and `ParticleEmitter3D`, with batching on or off. It is automatic. What only the old scene showed is freed once the new one has drawn and run 60 Simulation Steps (one second of play; a pause does not count), or as soon as yet another scene is loaded over one that was drawn, or when the load throws. Until then the images of both scenes are in memory. `unloadScene()` called by the game itself frees everything at once, so a scene loaded after it starts from nothing. What this does not cover, but for the shaders of a 3D scene, which are kept for longer (next point):
  - A material your game creates and disposes itself compiles again in the new scene.
  - What the old scene destroyed before the load, if nothing else in it used the same image or shader (the emitter of a player that died, say), was freed then: the new scene may upload that image and compile that shader again.
  - What the new scene has but did not draw in those 60 steps (a hidden sprite, one off camera, an emitter with no particle yet) may compile again when it first shows. Its image stays uploaded.
  - What first appears, or first grows, after those 60 steps with nothing holding it (a shot, an effect, a longer run of sprites) may upload its image and compile again. [`game.assets.prepare()`](#gameassets-textures-preload-and-assets-ready) keeps such an image on the GPU across scenes.
  - A lit scene whose Tilemaps have `solidTiles` may upload its occluder map again: a few bytes of data, not an image.
- **The shaders of a 3D scene that replaces another** (issue #488, ADR 0080). A scene that was never drawn has none to keep: [`game.loadSceneCompiled()`](#new-in-0390-compile-a-3d-scene-before-showing-it) compiles them before it shows. They are kept whatever draws with them: a `Model`, its copies, lights and shadows, particles, the environment, the sky, the fog, the Post Effects or a material of your own. In its first 60 Simulation Steps a 3D scene compiles nothing that the one before had compiled. After them it still compiles nothing for what the one before had at its own 60th step or drew later, however late it shows, and also when the old scene had destroyed it. The shaders are checked when the new scene has run those 60 steps, or when yet another scene is loaded over it before that, once it was drawn: one that nothing uses then, nor has used since the check before, is freed. `unloadScene()` called by the game itself frees them all at once. What this does not cover:
  - The glb files that were drawn stay on the GPU, with their geometries and textures, until `game.dispose()`. What each scene creates, basic shapes, joined copies and shadow maps, is freed with it and made again by the next one.
  - What the old scene drew only in its first 60 steps, such as an effect as it starts, compiles again if the new one first shows it after its own 60. So does what nothing showed from one check to the next, about a whole scene.
  - An Environment Light compiles shaders to prepare its image, and they are freed as soon as it is ready. A scene with the same environment as the one before takes it as it is; one with another image, or that comes after a scene with no environment, compiles them.
  - While a scene lasts its shaders only add up. A `Model` with another number of `copies` may need another one, so a game that spawns a different number each time keeps one for each until its scenes go by.
- **Reusable slots and buffers.** A destroyed sprite's slot goes to the next spawn of its key. Each run draws through a pooled instance buffer sized by that run: 16 instances at first, doubling when a longer run needs it, never shrinking during the scene. A key drawn as several runs keeps one buffer per run, so instance memory stays proportional to the sprites drawn. A scene that replaces another draws with the buffers of the keys both show, at the size they had grown to, and those it has not used are freed with the rest of the old scene; after an `unloadScene()` of the game's own, every buffer starts at 16 again. Once the buffers have grown to a scene's longest runs (and as many runs as it ever splits into), spawning, destroying and reordering sprites allocates no GPU objects.
- **Turning it off.** Scene JSON `"render": { "batch": false }` (the editor's **Sprite batching** toggle in the scene inspector) restores the per-sprite path: one mesh, one material and one draw call per sprite. Use it to rule batching out when a scene looks different than you expect, or while debugging draw order; the cost is one draw call per sprite, which is what dominates frame time with thousands of sprites.

Under batching, the object a sprite adds to its entity is a hidden placement anchor that is never drawn. Hide or show a batched sprite through its entity (`entity.node.visible`, as `Health` blinking does); the anchor's own `visible` is not read for the batched draw, and setting it to true makes three also draw the anchor as a plain quad (without the sprite's tint or frame) — leave it alone, or use `render.batch: false` when code needs one real mesh per sprite.

How much batching saves depends on how interleaved a scene is: one texture over the whole scene draws in one call, while a top-down scene that alternates many textures by y gains little. Runtime Snapshots are unchanged — batches are not entities, and sprites report the same state either way.

## Tall Tiles (2D)

A Tilemap draws its tiles as one flat layer, except its **Tall Tiles** (ADR 0041): a tree, a pillar or a wall that stands up out of the map, in front of a character standing behind it and behind one standing in front of it.

```json
{
  "type": "Tilemap",
  "props": {
    "texture": "src/art/walls.png",
    "cols": 1,
    "rows": 2,
    "mapWidth": 2,
    "mapHeight": 2,
    "cells": [-1, 1, 1, -1],
    "solidTiles": [1],
    "tallTiles": [{ "tile": 1, "height": 2 }],
    "tallLayer": 0
  }
}
```

- **Marking a tile.** Each entry of `tallTiles` is `{ tile, height }`. `tile` is the sheet cell you paint, the Tall Tile's base; the `height − 1` cells above it in the same sheet column (`tile − cols`, `tile − 2 × cols`, …) are stacked on it. Above, the 1×2 sheet's bottom cell (tile 1) is a wall's base and its top cell (tile 0) is drawn on top of it. A height of 1 is a one-cell tile that still y-sorts, like a fence or a bush. An entry that is not two whole numbers, or repeats a tile, is skipped; `validate_project` reports it (`invalid-tilemap-param`).
- **Sorting.** Each painted Tall Tile is one y-sort entry, at the centre of its cell (projected on the isometric grid), where an entity standing on that cell sorts, in the `tallLayer` band (default 0, where sprites stand; a value that is not a finite number counts as 0). The whole stack shares that one anchor. Flat tiles keep drawing at `layer` and take no part. Tall Tiles sort whenever the scene does (`render.sort: 'y'`); in a scene that does not, they stand at `tallLayer × 0.01` like a sprite of that layer.
- **Drawing.** Each sheet cell of a stack is drawn on the flat tile's quad (the cell, or on the isometric grid its diamond's 2:1 box), one quad height higher per level. The quads are Sprite Batch instances of the tileset's texture, so a row of Tall Tiles of one tileset draws in one call; with `render.batch: false` each quad is a mesh sharing the Tilemap's material. A Tilemap with no texture, or whose texture failed, draws them in its `color`. Neither its flat tiles nor its Tall Tiles scale or turn with its entity, or with a parent (ADR 0064): they draw on its grid, where it collides.
- **What they do not change.** Collision still comes from `solidTiles` and `oneWayTiles`, and light occlusion from `solidTiles`, cell by cell; the stacked cells above a Tall Tile block nothing. The Pointer does not pick Tall Tiles, as it does not pick flat tiles.
- **Cost.** Only Tall Tiles pay: one y-sort entry each per frame, and one hidden anchor and instance slot per quad. Off-camera quads are culled like sprites.

The isometric archetype's `tiles/walls` prefab is one: the dungeon's walls are a Tilemap of it.

## Lighting and Post Effects

A scene can be lit (issue #78, ADR 0026). The Ambient Light and the Post Effects work in 2D and 3D scenes; the `Light` component, the occlusion of its light by solid tiles, Emissive drawables and the light-map below are 2D only (a 3D scene's lights, its Environment Light, its fog and its sky are under [3D scenes](#3d-scenes)). Without lighting and without a Post Effect a scene is drawn exactly as before: one render straight into the canvas, no render target.

```json
"render": {
  "lighting": { "ambient": { "color": "#5a6a9a", "intensity": 0.3 } },
  "post": {
    "vignette": { "intensity": 0.45, "radius": 0.35 },
    "colorGrade": { "tint": "#ffeedd", "contrast": 1.1, "saturation": 0.9 }
  }
}
```

- **Ambient Light.** `render.lighting.ambient` is where no light reaches: `color` (`#rrggbb`, default `#ffffff`) times `intensity` (0..1, default 1). `game.lighting.ambient` reads it and sets it at runtime, field by field (`game.lighting.ambient = { intensity: 0.2 }`), so a day/night cycle is a `game.time.tween` whose `onUpdate` sets it. Setting it lights a scene that declared none. It dies with its scene: a scene load or swap takes the next scene's value.
- **Light.** A component: `radius` (logical units), `color`, `intensity` (≥ 0), `bands` (0 smooth, up to 16 equal steps), `softness` (0 hard shadow edge, up to 1), `castShadows` (default true) and `offsetX`/`offsetY` from its entity. Its falloff is `1 − smoothstep(d / radius)`, measured in logical space, so on an isometric screen it is a 2:1 ellipse. Lights add to the Ambient Light and never darken; the sum clamps at 1. A scene with a live Light is lit even without `render.lighting`, but under full Ambient Light (`#ffffff`, 1) a light changes no pixel, so such a frame skips the light-map altogether. `game.lighting.lights` lists them.
- **Occlusion.** Only Tilemap `solidTiles` stop light: a point whose line to the light crosses a solid tile other than its own is in shadow, while the solid tile itself keeps the light that reaches it (its lit face). Every Tilemap of the scene contributes; the grid is rebuilt only when a Tilemap spawns, is destroyed or changes its tiles. Props with a `Solid` and moving entities cast no shadow.
- **Emissive.** `Sprite`, `AnimatedSprite` and `ParticleEmitter` take `emissive: true`: drawn after the light-map at full brightness (a flame, sparks), still in their own order and Sprite Batch runs. Every drawable discards its fully transparent texels, so an Emissive drawable behind a lit sprite shows through that sprite's transparent texels and stays hidden behind its opaque ones. Engine-wise they sit on `EMISSIVE_LAYER`; `setEmissive(object, true)` puts any three.js object there.
- **How a lit frame is drawn.** The scene without its Emissive drawables goes straight to the canvas as always; then a light-map — an 8-bit target the size of the fixed `resolution` (nearest upscale), or of the drawing buffer without one — cleared to the Ambient Light and lit by one quad per Light is multiplied over it; then the Emissive drawables. The multiply works on the canvas's sRGB values, so Ambient Light 1 with no light leaves the frame identical.
- **Post Effects.** `render.post.vignette` (`intensity` and `radius`, 0..1) darkens towards the corners; `render.post.colorGrade` (`tint`, `contrast` and `saturation` 0..2, 1 = unchanged) grades the frame. With either of them on, or an exposure or a gamma other than 1, the frame (lighting and Emissive drawables included) renders into an 8-bit target (half-float with `hdr`, below) at the light-map's size, drawn exactly as onto the canvas (sRGB-encoded, blending on sRGB values, so no sprite edge changes), and one full-screen pass applies the effects and writes it to the canvas. `game.post.vignette` and `game.post.colorGrade` read and set them field by field over the current values, like the ambient (null turns one off); they die with their scene. Camera Effects stay above and are never altered.
- **Exposure and gamma.** In 2D and 3D scenes alike, `render.post.exposure` (0..8) multiplies the frame's light: 2 doubles it, 0.5 halves it, 1 leaves it as drawn and 0 takes all of it away, a black frame unless a color grade lifts it: the grade applies after the exposure, so a `contrast` below 1 turns that black into a dark grey (about 26 of 255 at 0.8). `render.post.gamma` (0..4) raises the finished frame to 1 / gamma: above 1 it brightens the midtones, below 1 it darkens them, black and white stay where they are. It works on each color channel apart, so 0 turns every channel below its maximum black or almost black and keeps the full ones: white stays white and a pure red stays red. Set `game.post.exposure` and `game.post.gamma` to change them live, for a fade or a brightness setting: a value out of range is clamped, and one that is not finite is the neutral 1. Without `hdr` the exposure starts from an 8-bit frame, so raising it brings back no detail that already clipped and may show bands in dark tones.
- **High dynamic range (3D only).** `render.post.hdr: true` draws a 3D scene into a half-float target, where light brighter than white keeps its value, and rolls it off with ACES tone mapping instead of clipping it. The tone mapping is part of the option and covers the whole frame, the background included, so colors shift a little from the declared ones. `game.post.hdr` only reads it: it is fixed when the scene loads. A 2D scene ignores it.
- **Bloom (3D only, needs `hdr`).** `render.post.bloom` makes light brighter than its `threshold` spread a soft halo around it: a torch, a glowing sword, a spell. `intensity` (0..4, default 0.5) is how bright the halo is, `radius` (0..1, default 0.5) how far it spreads, and `threshold` (0 or more, default 1) the linear light where it starts: 1 is white, so an ordinary lit wall stays as it was, and lower values make it glow too. `"bloom": {}` takes the three defaults. A pixel is compared by its brightest channel, so a pure blue above white glows like a white does. The whole frame counts, whatever drew it, and no object opts in or out. The halo's size is measured in pixels of the frame, so it looks wider on a frame with fewer of them. Set `game.post.bloom` to turn it on, change it field by field over the current values (`game.post.bloom = { intensity: 2 }`) or turn it off with null, in any 3D scene that declares `hdr: true`, also one that declares no bloom; the first frame that has one builds its targets and compiles its shaders, which may take longer than a frame. Without `hdr: true` the bloom is ignored, with one warning in the console per scene.
- **Ambient occlusion (3D only).** `render.post.ambientOcclusion` darkens the Ambient Light, and the Environment Light with it, in corners and where objects touch: a crate sits on the floor instead of floating over it. `intensity` (0..2, default 1) is how much, from none to twice what is computed, and `radius` (0..10, default 0.5) how far around a point an object counts, in world units: 0.5 suits corners and contacts at the scale of a character. `"ambientOcclusion": {}` takes both defaults. It needs no `hdr`. Only the light that comes from everywhere loses anything: a Sun, a torch, an emissive material and a bloom stay as bright as they were, so a corner a torch lights shows less of it, and a scene with a dim Ambient Light shows little. It multiplies with the occlusion a glTF brings of its own (`occlusionTexture`). Opaque surfaces that write their depth cast it and lit ones take it; a transparent material, a particle or a sprite does neither, and an unlit material only casts it. A material that writes its own final color, with no light of three's in it, takes none. It is computed at half the size the scene is drawn at, with a pattern fixed on the screen, so a still camera shows a still image. Set `game.post.ambientOcclusion` to turn it on, change it field by field over the current values (`game.post.ambientOcclusion = { radius: 1 }`) or turn it off with null, in any 3D scene, also one that declares none. Going on or off, an intensity or a radius of 0 included, compiles the scene's materials again, which may take longer than a frame: do it on a load or in a menu, and fade the intensity down to a small value rather than to 0. In a 2D scene it is ignored, with one warning in the console per scene.
- **Depth of field (3D only).** [`render.post.depthOfField`](#new-in-0380-depth-of-field-in-3d-scenes) keeps a chosen distance sharp and blurs what is closer or farther away. It follows the camera’s aim unless given a fixed distance. It is off by default and can be changed live.
- **Order.** The ambient occlusion is part of the light the scene is drawn with, before any other effect, and a [fog](#3d-scenes) covers it as it covers the rest of that light. Depth of field filters that composited frame before bloom and exposure. The bloom is added to the frame on linear light, before exposure and tone mapping, which work on linear light too; then the color grade, the vignette and, last, the gamma work on the canvas's sRGB values.
- **Validation and snapshots.** `validate_project` reports an out-of-range render field as `invalid-scene-render` and a Light param outside its range as `invalid-light-param`, naming it, and `render.post.hdr`, `render.post.bloom`, `render.post.ambientOcclusion` or `render.post.depthOfField` in a 2D scene, or a `bloom` without `hdr: true` in a 3D one, and a `render.lighting.environment`, a `render.lighting.fog` or a `render.lighting.sky` in a 2D scene, as `invalid-scene-render` too. At runtime out-of-range values are clamped, except invalid depth-of-field blocks or patches, which are ignored. Every Runtime Snapshot carries `lighting: { ambient, lights: [{ entity, id, x, y, radius, color, intensity, bands, softness, castShadows }] }` in logical coordinates and `post: { vignette, colorGrade, hdr, bloom, ambientOcclusion, exposure, gamma }` (off is null, `false` for `hdr` and 1 for `exposure` and `gamma`). `post.depthOfField` is included when configured, with a `null` focus distance for following the aim.

The CPU reference of a light-map texel — `lightFalloff`, `lightVisibility`, `lightMapValue` — is exported for tools and tests; the shader follows it.

## Pixel-perfect 2D scenes

Pixel art samples with nearest filtering (`pixelArt` on a Sprite, an AnimatedSprite, a Tilemap or a ParticleEmitter), but a following camera moves by fractions of a pixel every Simulation Step, so the art shimmers as texel edges land on one side of a pixel boundary and then the other. A 2D scene with `"render": { "pixelPerfect": true }` (the editor's **Pixel-perfect** toggle in the scene inspector) draws on whole pixels instead (ADR 0040):

- **Frame Pixels.** A Frame Pixel is one pixel of the fixed `resolution`, or one drawing-buffer pixel without one: `game.view / resolution.height` world units, or `game.view / drawingBufferHeight`, and across, the view's width over the frame's. At a fractional device pixel ratio three floors the drawing buffer on each axis, so each axis snaps to its own pixel. The engine knows no pixels-per-unit; to make one art pixel one Frame Pixel, set the camera's `zoom` to `resolution.height / pixelsPerUnit` (the camera inspector's **Match game resolution**).
- **Only what is drawn snaps.** Follow, deadzone, lookahead, smoothing and limits compute the camera's center every Simulation Step exactly as without the switch, and `game.camera.position` stays that smooth center. Each frame is drawn from it plus the shake offset, moved by at most half a Frame Pixel so the view's edges fall on whole Frame Pixels, and the camera is put back after the draw, as a shake is. The same Simulation Steps draw the same pixels. Anchored Pieces are placed from the drawn center, so they move with the art.
- **Under a fixed resolution the frame is drawn at that resolution.** The scene — lighting, Emissive drawables and Post Effects included — renders into a target of the resolution's size without MSAA, then one pass draws it onto the canvas with nearest sampling at the largest whole scale that fits, centered: a 640×360 frame fills a 1920×1080 canvas at 3 and sits at 2 (1280×720) on a 1366×768 one, the rest cleared as letterbox. A canvas smaller than the resolution scales the frame down into the usual letterbox. The Pointer, Anchored Pieces, the Fade and Flash layers and `game.worldToScreen` all map through that same rect, `game.pixelFrame.viewport(width, height)`. A sprite needs no snapping of its own there: drawn at one sample per Frame Pixel, it lands on whole pixels wherever it is.
- **Without a fixed resolution** (`game.json`'s `fill` mode) the frame is the canvas: the camera snaps to drawing-buffer pixels, which stops the still parts of the level shimmering, and a moving sprite can still land between two of them.
- **What it costs.** The camera moves in whole Frame Pixels, so a 320×180 frame on a 1080p screen steps six screen pixels at a time and the end of the smoothing is visibly stepped. Under a fixed resolution a zoom that does not match the art draws its pixels one or two Frame Pixels wide, unevenly. Art drawn at `pixelsPerUnit` with a matched zoom is even.
- **Validation and snapshots.** `validate_project` reports a `render.pixelPerfect` that is not `true` or `false` as `invalid-scene-render` (a string `"true"` turns nothing on), and the option in a 3D scene, where it is ignored. A pixel-perfect scene's Runtime Snapshot adds `view.drawn`, the `[x, y]` center the next frame is drawn from, beside the smooth `view.position`.

The platformer archetype's demo and blank scenes are pixel-perfect. Its stock art is not on one pixel grid (the dog's 16-pixel frames span 1.4 units), so in its template's `fill` mode it shows the camera snap; a game that wants even pixels sizes its art at `pixelsPerUnit`, fixes the resolution and matches the zoom.

## Entity parenting

An entity can hang from another, its parent (ADR 0050): a sword in a hand, a lamp on a moving platform, a group of pieces that moves as one. A child keeps a local transform, its position, rotation and scale in its parent's frame, and the engine places it in the world from it.

```json
{ "name": "Shuttle-1", "prefab": "tiles/shuttle", "position": [10, 2] },
{ "name": "Lamp", "parent": "Shuttle-1", "position": [0, 1.5], "components": [{ "type": "Light", "props": { "radius": 3 } }] }
```

```ts
const sword = game.spawnPrefab('objects/sword', { parent: skeleton, bone: 'handslot.r' })
lamp.attach(cart) // hangs it from the cart where it stands
lamp.local?.position.set(0, 2, 0) // or moves it in the cart's frame
lamp.detach() // a root again, where it is
```

- **World values stay world.** `entity.position` and its node's rotation and scale are world values for every entity, children included, so overlaps, queries, the camera, audio, Anchored Pieces, y-sort and picking treat a child like any entity. `entity.local` is a child's local transform (null for a root). Writing a child's world `position` moves it as writing `local` does: the engine takes the new pose into its local transform, in the frame its parent had when it was last placed.
- **When it resolves.** In each Simulation Step the engine places every child after the component updates and, in 3D, again after the Rapier step; Hitbox and sensor events come after. It also places them before each frame is drawn. Parents are placed before their children, in the order they were attached: the same scene plays the same way on every run.
- **The scene file.** The entities array stays flat: a child names its parent with `"parent"` (the first entity of that name) and its transform is local, so reparenting changes the child's own lines. The loader spawns parents first whatever the order, and warns about a missing parent or a cycle (the child spawns as a root) and a shared name (the first entity of it).
- **Bones.** `"bone"` (or `attach`'s `bone` option) hangs a child from a node of its parent's glTF `Model`, by the name the glb gives it: the child follows the node's position and rotation through every clip, at the parent entity's scale. Until the Model loads, it hangs from the parent itself; an `attach` that kept the entity where it was keeps it there again when the bone appears. A `bone` that is not a string warns and is ignored. When the glb repeats a name, a Bone Path names each node by names above it (ADR 0060): `"Knight/hand.r"` and `"Squire/hand.r"` are the `hand.r` under `Knight` and the one under `Squire`, at any depth; a name or path several nodes answer takes the first in the file's tree order, and `validate_project` warns (`ambiguous-bone`) with a path for each.
- **Mirroring (2D).** A parent whose Clip Target draws flipped (a top-down or isometric character facing west plays its east clip mirrored) lends its children a mirrored frame (ADR 0060): a child at local `[0.5, 0.2]` stands at its parent's `x - 0.5`, its rotation mirrors and it draws mirrored (its world x scale is negated), and so do its own children. Its `local` does not change, and a child flipped itself under a flipped parent draws unmirrored. A world write is read in the frame of the child's last placement, so one made in the step the parent turns crosses over with the turn. A parent turned by a negative x scale (the platformer motor) mirrors them the same way. A child's Hitbox, Solid or DynamicBody turns with it, its x offset and polygon mirrored (ADR 0062, [Mirrored bodies](#mirrored-bodies-2d)), so its box may sit off its origin. In an isometric scene the mirror swaps where a child stands instead (ADR 0063): a child at local `[0.5, -0.5]`, one unit east of its parent on screen, stands at the parent's logical `(x - 0.5, y + 0.5)`, one unit west, while its rotation and scale mirror as in a flat scene. Write it on the side the unmirrored art faces: east, for the isometric archetype, whose `w`, `nw` and `sw` are `e`, `ne` and `se` mirrored.
- **Physics.** A 2D child with a `Solid` moves through `moveSolid`, carrying and pushing riders like a moving Solid, when its parent moves inside the Simulation Step (a component's `onUpdate`); a parent a `game.onUpdate` callback moves takes it along without carrying. A 3D child's fixed `Collider` (no `RigidBody`) is moved with it before each Rapier step. A 3D child with a `RigidBody` is not placed: Rapier owns its pose.
- **Destroying.** Destroying an entity destroys its children first; a scene swap destroys them all. `detach()` keeps an entity where it is.

## Prefab children

A prefab can hold child entities (ADR 0061), which every instance of it spawns hanging from it: a skeleton's sword in its hand.

```json
{
  "waicaPrefab": 1,
  "type": "character",
  "components": [{ "type": "Model", "props": { "src": "waica:tp-skeleton-warrior" } }],
  "children": [
    { "name": "Sword", "bone": "handslot.r" },
    { "name": "Blade", "parent": "Sword", "position": [0, 0.6, 0], "components": [{ "type": "Model", "props": { "shape": "box" } }] }
  ]
}
```

```json
{ "name": "Skeleton Gate", "prefab": "characters/skeleton", "childOverrides": { "Blade": { "Model": { "color": "#d4af37" } } } }
```

- **The list.** `children` is flat, like a scene's entities: a child names the child it hangs from with `parent`, or hangs from the root without one, and `bone` hangs it from a node of that one's glTF `Model`. Its transform is local. It holds its own `components`, never a `prefab` of its own.
- **Spawning.** A scene's entry, `spawnFromJson` and `game.spawnPrefab` spawn the root, then each child, what it hangs from first. A child keeps the name the prefab gives it. In a scene the prefabs' children spawn after every entry, so `game.find` gives a scene's entry before a child of the same name. A parent no child is named, or a cycle, warns and hangs the child from the root.
- **Overrides.** `childOverrides` reaches the first child of a name, in the shape of `overrides`, which stay the root's. `resolvePrefabChildren(entry, prefabs)` gives an instance's children with its overrides applied.
- **Destroying.** Destroying the instance destroys its children first. `prefabInstanceRoot(entity)` gives the instance a child spawned with, null for any other entity.

## 3D scenes

A scene declares its space (ADR 0027): `render.space: '2d'` (the default) or `'3d'`. `game.space` reports the live scene's, `'2d'` with no scene. In a 3D scene `z` is a world axis (Y is up, the ground is the XZ plane, the default camera looks down −Z), the frame is drawn straight to the canvas with a depth buffer deciding what is in front, and there is no layer band, y-sort, isometric projection, Sprite Batch or light-map. `render.post` still works, and only here do its `hdr`, `bloom`, `ambientOcclusion` and `depthOfField` ([Lighting and Post Effects](#lighting-and-post-effects)). `validate_project` rejects `render.sort`, `render.projection`, `render.batch` and `render.pixelPerfect` in a 3D scene, a 2D component on a 3D scene's entities and a 3D component in a 2D scene (`component-space-mismatch`). A component declares its space on its class, `static space = '2d' | '3d' | 'both'` (absent means both): `Sprite`, `AnimatedSprite`, `Tilemap`, `Solid`, `DynamicBody`, `Hitbox`, `Light`, `ParticleEmitter` and the behaviors of `@waica/behaviors` that read or move x/y as the orthographic plane or need a 2D sibling (the 2D motors, `Hazard`, `Interactable`, `Dialogue`, `ClickToMove`, and the particle cues `DamagePuff`, `DustPuffs`, `DustTrail`, `SwingSparks`) are `'2d'`; `Model`, `Animator`, `Sun`, `PointLight`, `SpotLight`, `ParticleEmitter3D`, `Collider`, `RigidBody` and `CharacterMotor` are `'3d'`; `StateMachine`, the behaviors that only react to an overlap or read y as up, and a project-owned component without a marker are allowed in both (a project-owned component says otherwise with its own `static space`).

```json
{
  "waicaScene": 3,
  "render": { "space": "3d", "lighting": { "ambient": { "color": "#b8c8ff", "intensity": 0.6 } } },
  "camera": { "kind": "perspective", "position": [0, 5.5, 11], "target": [0, 0.8, 0], "fov": 50 },
  "entities": [
    { "name": "Ground", "scale": [24, 1, 24], "components": [{ "type": "Model", "props": { "shape": "plane", "color": 5081930 } }] },
    { "name": "Tree", "position": [4, 0, -1], "components": [{ "type": "Model", "props": { "src": "src/art/tree.glb" } }] },
    { "name": "Daylight", "components": [{ "type": "Sun", "props": { "direction": [-0.5, -1, -0.35], "intensity": 3 } }] },
    { "name": "Lamp", "position": [2.5, 0, 3.5], "components": [{ "type": "PointLight", "props": { "intensity": 14, "distance": 10, "offsetY": 1.2 } }] }
  ]
}
```

- **Camera.** `{ kind: 'perspective', position, target, fov, near, far }`, defaults `[0, 5, 10]`, `[0, 0, 0]`, 60, 0.1, 1000; the 2D fields other than `follow` are not accepted. A 3D scene without a camera block gets the defaults. Without `follow` the camera is fixed by the scene; game code may move `game.camera`. With `follow: '<entity>'` it is the Orbit Camera (ADR 0031): it looks at the entity plus `lookHeight` (1.2) from `distance` (6) at `yaw` (0: looking toward −z) and `pitch` (20) in degrees, turned by the step's locked mouse movement times `sensitivity` (0.2 °/px; `invertY`) and by the Actions `orbitLeftAction`, `orbitRightAction`, `orbitUpAction` and `orbitDownAction` (`look_left`… by default) at `orbitSpeed` (120 °/s), pitch clamped to `minPitch`..`maxPitch` (−10..70), the wheel moving `distance` within `minDistance`..`maxDistance` (2..12); once per Simulation Step a ray toward it keeps it 0.2 in front of fixed level geometry (never nearer than 0.5; entities with a `RigidBody` never block it) without changing the chosen distance. A click on the canvas takes the pointer lock while it plays. `game.cameraYaw` is its yaw, `null` without one. `resize()` keeps the letterbox and sets the camera's aspect from the letterboxed size. Camera Fade, Flash and Shake work in 3D.
- **Model.** Draws a glTF/glb from `src` (a `waica:` uri or a project path under `src/art/`, [compressed](#compressed-glb-files) or not, loaded once through `game.assets.model(uri)`) or a primitive `shape` (`'box'`, `'sphere'`, `'plane'` — the plane lies on the ground) of a `color` (`0xrrggbb`) and a uniform `size`, with a standard (lit) material. With both `src` and `shape`, `src` wins. The entity's `position`, `rotation` and `scale` place it; `color` and `size` follow the inspector live, a new `src`, `shape` or list of `lighter` files rebuilds it. `handle` is the `ModelHandle` of the file it draws (null for a primitive and for copies): its clips play through an `Animator` beside it.
- **Ground with heights.** A 3D scene can use a heightmap as a `Model` source instead of a file or primitive:

  ```json
  {
    "name": "Hills",
    "position": [0, -2, 0],
    "components": [{ "type": "Model", "props": {
      "heightmap": "src/art/hills.png", "width": 200, "length": 200, "maxHeight": 12,
      "texture": "src/art/grass.png", "texturePeriod": 4
    } }]
  }
  ```

  The entity's position is the centre of the base. The image runs left to right along +X and top to bottom along +Z. Black is at the entity's Y, white is `maxHeight` above it, and colors use sRGB luma (ignoring alpha). The 256 levels of an 8-bit PNG are softened with one pass that averages each sample with its neighbours. This shortens fine terraces and softens a cliff by one sample. Very soft slopes can still have small flats in 8-bit images; use a 16-bit PNG to avoid them. Its heights are unchanged. Drawing, picking and the automatically added fixed `Collider` (shape `mesh`) share the same triangles, so bodies can rest or roll and characters climb according to their own controller. The smooth-shaded surface takes light and fog and receives and casts shadows. The editor's viewport draws the same surface; `inspect_runtime` shows its authored reference, size, material and loaded resolution, not its pixels.

  Use a static, non-interlaced PNG: grayscale, RGB or RGBA at 8 or 16 bits per channel, or an 8-bit palette. Each axis must have **2 to 513 samples**: at 513×513 there are 524,288 triangles per ground, with corresponding load time and memory for both drawing and collision. Reference a bundled `src/art/` file or a file served from `public/` (for example `/hills.png`, not `public/hills.png`). `width` and `length` are 0.001 to 1,000,000 world units and `maxHeight` is 0 to 1,000,000. Choose either a `color` (`#rrggbb` or `0xrrggbb`) or a repeating `texture`; the default is white. `texturePeriod` is the positive number of world units per repetition along either axis, default 1. Periods that make the UVs too large or too small to use are rejected.

  Use one ground per entity, with no explicit `Collider` or `RigidBody`. Omit rotation and scale: the ground follows only the entity's world position, even under a parent. `heightmap` excludes `src`, `shape`, `size`, `copies`, `lighter`, `drawDistance` and the wind fields. `validate_project` reports these conflicts, invalid fields and PNGs. Heights and material are fixed when the scene loads. The decoded image is shared for the life of the Game; each instance owns its fitted mesh and material. Before simulating, await `game.assets.ready()`. To avoid a download during a scene change, call `await game.assets.preloadHeightmaps(["src/art/hills.png"])` with the scene catalog registered, load the scene, then await Assets Ready before resuming. Navigation (`Chaser`, `Patrol`, click to move) over heightmaps is not supported yet: the grid's probes can start below a crest even if the character can climb it (deferred to #432 D5).
- **Ground with several materials.** On a heightmap `Model`, `groundMaterials` adds one to three layers over the existing base color or texture. Each layer has a `color` or a `texture`, with its own `texturePeriod` in world units (default 1). In the editor, use **New ground…** from the 3D scene's menu, then edit its materials in the entity Inspector. Height and weight images must already be in the project. Edits on a prefab instance stay in the scene; edit the prefab definition in its JSON file. The viewport draws the ground in Edit and Play, but does not paint it. The mesh and Collider do not change. Light, fog, shadows and `matte` work as on a single-material ground.

  ```json
  {
    "groundMaterials": {
      "weightMap": "src/art/hills-weights.png",
      "layers": [
        { "texture": "src/art/rock.png", "texturePeriod": 2 },
        { "color": "#907448" },
        { "texture": "src/art/snow.png", "texturePeriod": 6 }
      ]
    }
  }
  ```

  In the editor, the Inspector of a ground edits its size, its base look and these materials, one ground at a time: with several grounds selected it says to select one. It does not check a value before writing it. A value the game refuses (a `width` of 0, a `slopeAbove` of 91, a negative height, a period too small for the size) is written like any other: the ground stops drawing, the reason shows under its field in the words of `validate_project`, and one undo takes it back. The one exception is a texture period of 0 or less, which the field refuses with its reason. A chosen weight image is checked before it is applied; if the materials changed meanwhile the choice is dropped and the field says so.

  The layer texture chooser does not offer WebP files. A WebP texture reference written by hand draws in the game; in a project opened from a local folder, the editor's view may not show it.

  Paint the extra layers in **red, green and blue**, in that order. Black shows the base; half green shows half of the second extra layer and half base. Unused channels and alpha are ignored. Below a total weight of 1 the base fills the remainder; above 1 the active weights are normalized. The map stretches over the ground once, left to right along +X and top to bottom from −Z to +Z. Texels are interpolated linearly without applying a color profile or multiplying by alpha. Export a static, non-interlaced **RGB or RGBA** PNG with 8 or 16 bits per channel, 2 to 1024 samples per axis and at most 16 MiB through `IEND`. Re-export indexed/palette PNGs as non-indexed RGB or RGBA. Use a bundled `src/art/` reference or a path served from `public/`, as for the heightmap. Assets Ready waits for the map; it is read once per resolved URL in the texture cache. A missing or malformed PNG, or a download that hits the 15-second deadline, warns once and leaves the base material and Collider intact.

  To place layers by rules instead, omit `weightMap` and add a `rule` to every layer, e.g. `{ "slopeAbove": 35 }` for rock and `{ "heightAbove": 10 }` for snow. Height is local to the ground and slope is the angle of its surface normal from vertical. The weight is zero at and below the threshold and reaches full coverage one world unit or five degrees above it, respectively. Each rule blends over the result so far; a later layer at full weight covers everything below it. A map and rules cannot be used together. `validate_project` checks the final Model after prefab overrides, and `inspect_runtime` shows the authored layers and their source, not the resolved URLs or pixels.

  **Rendering cost.** With four textures and a map the ground still uses one material and one mesh, but its surface shader reads four albedos and one weight map instead of one albedo. Measured on an integrated GPU (AMD Radeon of a Ryzen 7 9800X3D, Chrome 157 on Linux) at 1920×1080, with a `matte` ground that fills four fifths of the view, 1024×1024 textures and a 256×256 map, as the median time of one frame of the engine with its GPU work finished:

  | Render Backend | One texture | Four textures and a map | Difference |
  | --- | --- | --- | --- |
  | WebGPU | 2.30 ms | 2.81 ms | +0.51 ms |
  | WebGL2 | 1.96 ms | 2.38 ms | +0.42 ms |

  That is about 3 % of a 60 fps frame. The cost is per pixel of ground on screen, so it grows with the resolution and not with the size of the ground.
- **Copies of a Model.** With `copies`, one `Model` draws its file or its shape once at each place it lists, in one draw call per material however many there are (issue #482, ADR 0078): a meadow is one entity. In a scene file they are a text, the copies separated by `;` and each of them nine numbers separated by spaces: `x y z`, the rotation in degrees (order XYZ) and the scale of each axis, never negative. `"copies": "-4 0 2 0 90 0 1 1 1;3 0 -1.5 0 12 0 0.8 1.2 0.8"` is two. They stand in the frame of their entity, so moving, turning or scaling it takes them all along. From code `copies` takes a list too, `model.copies = [{ position: [4, 0, -2], rotation: [0, 90, 0], scale: [2, 2, 2] }]`, where `rotation` and `scale` may be left out: assign another list to add, move or remove copies, since a change inside the one assigned is not seen. `''`, the default, draws the one model; `[]` is no copy at all and draws nothing. `writeModelCopies(list)` gives the text of a list, with at most four decimals, and throws a `RangeError` for an empty one, which has no text, or one with a copy that cannot be read; and `readModelCopies(value)` reads either back. One copy that cannot be read, such as one with eight numbers or a negative scale, leaves the `Model` with none and a warning that says which one. They are lit, fogged and shaded like any `Model` and follow its `color`, `size`, `castShadows` and `receiveShadows` live. What the camera does not see is not drawn, copy by copy, and a copy out of the frame still casts its shadow into it. **What a copy has not**: an entity, components, a name, clips, a click (the Pointer and the editor go through it) or a `Collider` of its own. What needs any of those, or is mirrored, is a `Model` without copies. A glb with a skeleton has no copies, and warns; an `Animator` beside them plays nothing and warns, `handle` is null, and a `mesh` or `hull` `Collider` covers one model, at the entity. Lines, points, morph targets and the GPU instances of a file are left out, with a warning. They are drawn the nearest to the camera first, or the farthest first when the material is transparent. `copyCount` is `{ total, drawn }`, how many there are and how many the camera saw in the last frame that drew them, which `inspect_runtime` shows; it is null without copies. The editor paints and erases them in the viewport (see **Editor**).
- **Far from the camera.** `lighter` is a list of files that a `Model` draws instead of `src` from some distance on, and `drawDistance` is how far it stops being drawn, with 0, the default, for never (issue #487, ADR 0082). `"src": "src/art/oak.glb", "lighter": [{ "src": "src/art/oak-far.glb", "from": 30 }], "drawDistance": 120` draws the whole oak up to 30 units from the camera, the lighter one from there to 120, and then nothing. The distance is in world units, from the camera to the entity, whatever its scale; with `copies`, each one has its own. Several versions may come in any order, one with an empty `src` is left out, one with no `from` starts at 30, and all of them load with the scene; [Lighter versions of a glb](#lighter-versions-of-a-glb) says how to make one. The change is a cut, with no blend. To go back to the version before, the camera has to come 5% nearer than the limit, so one that stays there does not flicker. The shadow is the one of the version that is seen, and a `Model` past its `drawDistance` casts none. A click, the `handle` and a `Collider` that takes its shape from the file stay those of `src`, whatever is drawn. While a version loads, and if it fails or has a skeleton, the one before it is drawn. **An animated `Model` draws no lighter version**, since only its own file is animated: one with a skeleton, or with an `Animator` beside it, keeps to `src` until its `drawDistance`, and warns. With `copies` an `Animator` changes nothing, since they are never animated, and they do take them. A file with a clip that nobody plays takes them too, and one whose nodes are moved by code stands still in its lighter version. A basic shape has no lighter version, and `drawDistance` works for it as for any other. A `lighter` or a `drawDistance` that cannot be read warns, and the `Model` is drawn as if it were not there. Both can be set from code, `model.lighter = [{ src, from }]` with loadable urls as for `src`, and are read before the next frame. The levels that a file brings by itself in the glTF extension `MSFT_lod` are ignored. `drawnVersion` says what is drawn: 0 for its own file or shape, 1 for the nearest of the lighter ones and so on, or `'none'`; with copies, how many draw each, `{ versions: [12, 80], none: 8 }`; and null for a `Model` that declares neither. The editor draws the same, from its own camera.
- **Wind.** `wind` sways a `Model` (issue #490, ADR 0083): it is how far its top goes to each side, in world units, with 0, the default, for no wind. Its base stands still, and what is in between moves by the square of its height, so halfway up it goes a quarter of `wind`: it bends. `windSpeed` is how many times a second it goes and comes back, 0.5 by default. `windMaterials` lists the materials of the glb that move, by their names in it, and an empty list, the default, moves all of them. A tree whose trunk stands still, and a meadow:

  ```json
  [
    { "name": "Oak", "components": [{ "type": "Model", "props": { "src": "src/art/oak.glb", "wind": 0.15, "windMaterials": ["leaves"] } }] },
    { "name": "Meadow", "components": [{ "type": "Model", "props": { "src": "src/art/grass.glb", "wind": 0.08, "windSpeed": 0.8, "copies": "-4 0 2 0 90 0 1 1 1;3 0 -1.5 0 12 0 0.8 1.2 0.8" } }] }
  ]
  ```

  The distance is the same whatever the scale of the entity or of the copy, and so is the direction, one for the whole scene. The wind passes over it as a wave, so the copies do not go all at once. The lighter versions go on with the same sway, by the height in the `Model`'s own file, and the shadows move too. It goes by `game.time.now`: a pause stops it, it is the same at the same time in two runs, and the editor draws it still until Play. A click, the `handle` and a `Collider` do not follow it. A name is looked for in the file of each lighter version too, and one that a file has not warns when it loads. A basic shape has no names and moves whole, and a `plane`, which has no height, does not move. A field that cannot be read warns and counts as left out. The three can be set from code and are read in the next draw. What the wind moves is drawn into the [shadow maps](#3d-shadows-and-migration) in every frame. What moves in a file is drawn with a clone of its material, made the first time the wind moves it, so what the game changes later in the file's own, such as its color, does not show on it. The wind is put on the meshes when a file arrives, when `wind`, `windMaterials`, `copies` or a shadow field is set and in each `setMaterial`. A material that the game puts on a mesh by hand stands still until then; from there on its clone is drawn, moved by the wind and by no `positionNode` of its own, if `windMaterials` is empty or has its name. Give it with `setMaterial` for it to stay as it is. The material of a basic shape has no clone, and a `positionNode` that the game puts in it by hand stays, in place of the wind.
- **Materials from code.** `model.setMaterial(material)` draws a `Model` with a material of the game's in place of the ones of its file or of its shape, and `model.setMaterial(material, 'leaves')` in place of the ones that its file calls so, which win over the other (issue #490, ADR 0083). It can be a node material written with TSL. It stays for whatever that `Model` draws from then on: a file that arrives later, its copies, its lighter versions, its shadow and another `src`. The fog and the lights reach it as any other, and the wind does not move it. A name that a file has not warns when it loads, and says nothing of a basic shape. A material with a node counts as moving for the [shadows](#3d-shadows-and-migration), since a node may move vertices: one that moves none, as the wet ground below, is marked with `material.userData.waicaStillShadow = true`, and its meshes are then drawn into a shadow map only when something of them changes. There is no way back to the materials of the file in that `Model` but to give it another material, so a ground that is wet only while it rains keeps one material and changes its values. Another scene has other `Model`s, so the component that asked asks again in its `onReady`. A ground that looks wet, with puddles:

  ```ts
  import { Component, Model, THREE } from '@waica/engine'
  import { color, mix, mx_noise_float, positionWorld, smoothstep } from 'three/tsl'

  // One for every scene, so it is compiled once. The game owns it, and disposes it when it is done with it.
  const wet = new THREE.MeshStandardNodeMaterial()
  // 1 in a puddle and 0 where the ground is only damp.
  const puddle = smoothstep(0, 0.4, mx_noise_float(positionWorld.xz.mul(0.35)))
  wet.colorNode = mix(color(0x4a4238), color(0x1b1a18), puddle)
  wet.roughnessNode = mix(0.7, 0.05, puddle)
  // Its nodes move nothing, so its shadow can stand still.
  wet.userData.waicaStillShadow = true

  /** Goes after the Model of its entity, in the list of its components. */
  export class WetGround extends Component {
    static override componentName = 'WetGround'
    override onReady(): void {
      this.entity.get(Model)?.setMaterial(wet)
    }
  }
  ```

  A puddle shines with what there is to reflect, so give the scene an Environment Light. **On copies, mind the normal map.** They are always drawn without the tangents of their file, and three then reads the green of a normal map the other way round. The engine does that for the materials of the file, but it draws yours as it is: on copies, or on any file with no tangents, a glTF normal map needs a negative `normalScale.y`, `material.normalScale.set(1, -1)`, and on a `Model` with no copies whose file has tangents a positive one. If you need both, give each its own material.
- **Reflections.** `createReflection3d(game, surface, entities?)` gives the reflection of the flat surface of `surface`, an entity with a `Model`, for a material of the game's to read (issue #553, ADR 0091). The plane goes through the origin of that entity and faces its +Y, as the `plane` shape does; a wall mirror is a `plane` turned upright. The puddles of a yard here reflect the characters and the fire, and not the grass:

  ```ts
  import { Component, createReflection3d, Model, THREE, type Entity, type Reflection3d } from '@waica/engine'
  import { positionWorld, sin, time, vec2, viewportUV } from 'three/tsl'

  /** Goes after the Model of its entity, the puddles, and that entity after what it reflects in the list of the scene. */
  export class Puddles extends Component {
    static override componentName = 'Puddles'
    private reflection: Reflection3d | null = null
    private readonly water = new THREE.MeshStandardNodeMaterial({ color: 0x20242c, roughness: 0.3 })

    // Made as the scene loads, so that `loadSceneCompiled` compiles what it draws.
    override onReady(): void {
      const chosen = ['Hero', 'Skeleton', 'Fire'].flatMap((name) => this.game.find(name) ?? [])
      this.reflection = createReflection3d(this.game, this.entity, chosen)
      // For waves, read it somewhere else: at the pixel's own place in the viewport, mirrored, plus an offset.
      const rippled = this.reflection.node.sample(viewportUV.flipX().add(vec2(sin(positionWorld.z.mul(8).add(time.mul(2))).mul(0.004), 0)))
      // What it holds is lit already, so it is added as the material's own light. How strong is the game's to say.
      this.water.emissiveNode = rippled.rgb.mul(0.5)
      this.entity.get(Model)?.setMaterial(this.water)
    }

    /** For an entity that arrives later, as one that a wave of enemies spawns. */
    show(entity: Entity): void {
      this.reflection?.add(entity)
    }

    override onDestroy(): void {
      this.water.dispose()
    }
  }
  ```

  - **What shows.** Without `entities`, everything but the surface, as with three's `reflector()`. With them, those and all that hangs from them, their particles and grounds of heights included, over the background or the sky of the scene. `add` and `remove` change the choice; `add` on a reflection of everything starts a choice with that entity alone, and an empty choice shows no entity. What the game adds to `game.scene` with no entity shows only without a choice.
  - **How it looks.** What is chosen is lit, shadowed and fogged as in the picture, with the shadows of what was left out too. The lights need no choosing. It has no ambient occlusion.
  - **What it costs.** One more draw of what shows, at half the size of the canvas each way, once in a frame, only while the surface is in view and the camera on its front side. No shadow map is drawn again for it, except one with a `shadowNode` of the game's own. Without a choice it costs about what `reflector()` does.
  - **Several surfaces.** Each reflection has one surface and its own choice, and each one in view adds a draw. Puddles at one height can be the copies of one `Model`, which are one surface. The surface of one reflection that shows in another has its last drawing.
  - **Compiled scenes.** `game.loadSceneCompiled` compiles and draws each reflection made by then, as one in an `onReady`, before it shows the scene, if its surface is in view at that moment. One made later, or whose surface is out of view then, compiles as it is first drawn.
  - **It goes with the scene**, and with its surface on the next Simulation Step; `dispose()` frees it before that, and `node` reads an empty texture from then on. The material is the game's to dispose.
  - **It warns once**, and reflects nothing, for a surface with no `Model` or a scene that is not 3D.
- **Animator.** Plays the glTF clips of the `Model` beside it (ADR 0029; mixing, ADR 0033): one `AnimationMixer` over the entity's own clone, advanced by the Simulation Step and never by a render frame (with `interpolate`, only the picture goes [between two poses](#drawing-between-two-steps)). It is the 3D Clip Target, so a `StateMachine` plays each state's clip through it and `clip:end` fires when a `loop: false` clip finishes. Params: `initialClip` (plays when the file settles, if nothing asked for a clip before it loaded — a `play` before the model loads is remembered and applied then; `clipsPending` is true meanwhile, so a `StateMachine` asks for its state's clip anyway), `fade` (seconds of fade between clips, default 0.15; `0` cuts) and `animationFiles` (issue #441), a list of other glbs whose clips it plays too, each named as `Model.src` is and loaded once however many characters share it. A file listed alone was made for the same skeleton, which means that its bones have the Model's names (no bone is renamed or converted). An entry can name the clip of its file (issue #558, ADR 0092), `{ file, as }`, with or without a `boneMap`: `play`, `initialClip`, `clips`, `blends`, `layers` and a state use that name, and the one inside the file no longer counts for the entry. `as` is for a file with exactly one clip: in one with several they keep their names and the Animator warns once. A file made for another skeleton of the same kind is `{ file, boneMap }` (issue #449), where `boneMap` names one of the `boneMaps` of `src/game.json`, `{ <name>: { hips: <the Model's hips>, bones: { <bone of the file>: <bone of the Model> } } }`, which the registry carries (`SceneRegistry.boneMaps`): its clips are converted once per Model, file and map, as the Animator is built, and shared by every character with the same three. Each paired bone then points where the clip means it to, whatever the two rest poses, which are the ones the glbs' nodes have, and the two sizes. Only the hips move in space, by the clip's travel (a separate root bone's included) times the ratio of the two hips' heights, so the feet stay by the ground; when the Model has a bone above its hips, the part of that travel over the ground goes to its top bone, where root motion reads it. Every other bone keeps its length, and a bone the map does not name matches by its own name. The two glbs must face the same way and stand on y = 0; a small twist along a limb may be left, and the clips' scale tracks and those of nodes that are not bones are lost. A Model of rigid pieces, with no skeleton, takes the clip's turns alone, as they are: its rest pose is not corrected and none of its pieces moves in space, the hips included. A map that is not in the registry warns and its file plays without one, and for a Model with a skeleton a map without usable `hips` warns and its clips move nothing in space. Their clips answer wherever a clip is named, and fade, blend and move the entity as the Model's own do; a name two files have is the Model's clip, else the first file's in the list (`animation-clip-shadowed`). The Model and every file settle before the first clip plays. A clip that moves a bone the Model lacks plays on the ones it has (`animation-file-missing-bones`); a file with no clip that moves a node of the Model, once its map is applied, adds none and is reported once with `console.error` (`animation-file-skeleton-mismatch`); a file that fails to load warns as a model does, and the other clips still play. A changed list builds the Animator again: the character holds its pose while the files load, and then the last clip asked for plays. Code that sets it on a live Animator passes loadable urls, as for `Model.src`, and a bone map by its name or as an object. The `clips` prop, authored in JSON like `AnimatedSprite.clips`, holds per-clip overrides keyed by the clip name, which is the glTF's or the `as` of its file: `{ loop: false }` plays once and holds the last pose, `{ speed: 2 }` doubles the rate, and `clips.<name>.fade` is the fade into that clip in place of `fade` (`0` cuts into it); `clips.<name>.rootMotion: true` (issue #207, ADR 0046) moves the entity by the clip's root travel instead of playing it in place: each Simulation Step reads the X/Z travel from the clip's unpinned track (wrapped loops and `speed` included). Set the Animator's `rootBone` to the joint's original glTF name, for example `"Hips"` when the top joint is stationary. Omit it or choose **Automatic** (`""`) to use the top of the first skeleton. The editor offers the joints of the sibling `Model`; duplicate joint names cannot be distinguished by name alone. The base holds the joint at its rest X/Z in entity space, leaving height and (unless the clip opts into [root turn](#turning-clips)) rotation animated. The travel follows the entity's facing and is weighed like the pose (including fades and blend points). If a converted clip puts its mapped hips' planar travel on the top joint, naming those hips extracts that travel and anchors both joints. A kinematic `RigidBody` gets the travel after component updates and before physics, with that step's facing, through the character controller on top of `desiredVelocity`. Entities without a body still move during the Animator's update, so a later component can clamp the new position; turn a bodyless entity before the Animator to move in the new facing. Other bodies stay put and warn once. `clips.<name>.inPlace: true` (issue #564) holds the joint on x and z the same way and hands that travel to nobody, for a clip whose entity the game moves by itself; it is ignored beside `rootMotion: true` (see [Play a clip that travels in place](#play-a-clip-that-travels-in-place)). An edit-mode preview moves nothing. An invalid selection, a file without a skeleton in Automatic, or a clip without the selected position track cannot extract travel; `validate_project` reports each before Play (`invalid-root-motion`, `root-motion-without-skeleton`, `root-motion-without-root-track`). `loop`, `speed`, `rootMotion`, `rootTurn`, `inPlace` and `rootBone` are read when the actions are built, and `fade` at every `play`. `setClipTime(second)` holds the clip that plays at a second and `setClipTime(null)` lets it go on from there, `play(name, { at })` starts a clip at a second, and `clipDuration(name)` is how long one lasts: see [Choose the second that a clip shows](#choose-the-second-that-a-clip-shows) (issue #562, ADR 0094). `setBoneTurn(bone, [x, y, z])` turns a bone over what the clips do, in radians around the character's axes, and `null` takes it out: see [Turn a bone over the clip](#new-in-0400-turn-a-bone-over-the-clip) (issue #566, ADR 0095). A fade moves the entering clip from its current weight to 1 and every other sounding clip from its current weight to 0, so an interrupted fade never jumps, and a clip asked for again while it still carries weight continues from its time (a silent one or a finished one-shot restarts). The `blends` prop holds 1D blends, `{ <Name>: { param, points: [{ clip, at }], smoothing } }`: each is a virtual clip that `play` and a state's `clip` accept (its name joins `clipNames` and it never finishes), mixing the two points around the value of its parameter linearly, every clip on one shared phase; `setParam(name, value)` aims a parameter (0 until written, kept when set before the file loads, a non-finite value ignored), which follows by a first-order lag whose time constant is the blend's `smoothing` in seconds (default 0.15; not a duration: each step closes dt / `smoothing` of the gap, so 0.15 covers about 65 % of a jump in 0.15 s); a blend's `param` and `points` are read when the actions are built, its `smoothing` every step. The `layers` prop (issue #460, ADR 0068), `{ <name>: { bones, clip } }`, names parts of the skeleton that can play a clip over what the rest of the body, the base, is playing: each bone of `bones`, by its name in the glb (the first in the tree, when the file repeats it), takes everything under it, and the optional `clip` plays from the start. `playLayer(layer, clip)` plays any clip of the files there, never a blend, and `stopLayer(layer)` gives the bones back to the base. They fade as `play` does, into the clip over its own `fade` or the Animator's and back over the Animator's, from the weight there is; asking again for what a layer is already doing changes nothing, and the last thing asked before the file loads, or before a Model rebuild, holds after it. A one-shot (`loop: false` in `clips`, for the base too) gives its bones back when it ends, and `layerFinished(layer)` is true from then until the next `playLayer` or `stopLayer` on that layer (a Model rebuild does not play it again, and it reads false only until the clips are there), while `clipFinished`, `clip:end` and the `StateMachine` keep to the base. The bones out of every layer keep exactly the pose of the base, and so does a layer's bone that its clip does not move; root motion comes from the base alone, so a `rootMotion` clip, like an `inPlace` one, plays in place on a layer. A bone two layers take is the last declared one's, even while that one is silent: it then follows the base, not the other layer. Two clips in a row on a layer should move the same bones, since one that only the first moves jumps when that fade ends. A layer with `mode: 'additive'` (issue #465, ADR 0073), `{ mode, bones, clip, reference }`, adds its clip to the pose below instead of replacing it: how far each bone goes from the first frame of the clip that `reference` names, or of the clip itself without one, on its `bones` or, without that field, on the whole body. It takes no bone from another layer, adds to the base and to the layers declared before it, and a layer that replaces and is declared after it covers it, by its weight, on the bones it takes. `setLayerWeight(layer, weight)` sets how much of it the pose takes, from 0 (exactly the pose below) to 1, where it starts, a value outside brought to the nearest of the two; the fades are multiplied by it and it holds until the next call, through a stop, another clip and a Model rebuild. A clip that holds one pose adds nothing without a `reference`. `layers` is read when the actions are built; one that is malformed is left out, and an unknown layer, bone or clip warns once. The editor edits them, and its edit-mode preview shows the base alone. A Model rebuild (a new `src` or `shape`) is noticed on the next step: the Animator drops the mixer over the old clone, attaches to the new one and asks for the clip it was playing. Clip names match the file, or the `as` given to it, exactly (a state's `clip` override maps `idle` to a pack's `Idle`); an unknown name warns once, as do a blend named like a clip of the file (the clip wins) and a blend point whose clip the file lacks (it is skipped). `previewStep(dt)` advances it alone while the Game does not simulate, following a rebuilt or late Model as a step does (the editor's edit-mode preview of a blend; a no-op in play), and `previewReset()` ends such a preview as a freshly built stage starts: no parameter written, every clip stopped (the rig back in its built pose) and `initialClip` from its start. `inspect_runtime` shows `{ loaded, current, time, playing, poseHash, weights, params, rootBone, rootMotion, rootTurnRadians }`: `weights` is each glb clip's effective weight above 0 (the clips fading out included), `params` the smoothed values, `rootBone` the effective joint even when nothing travels (`null` if unresolved), and `rootMotion` the `{ x, z }` root motion asked to move the entity by on the last step (what it asked: the controller may stop a kinematic body short of it), and with a blend playing `current` is its name and `time` its phase in seconds of the interpolated cycle; an Animator with layers adds `layers`, each with the `current` clip it plays (null while its bones follow the base) and its `weights`, and an additive one with its `mode` and its `weight` too, which its `weights` do not count. In a 2D scene it creates nothing and `play` is a no-op; without a `Model` file beside it it warns once at runtime and `validate_project` reports `animator-without-model` per scene entity (an instance may complete its prefab with a `Model.src` override), while `missing-clip` checks its states, `initialClip`, override keys and blend points against the clips of the Model's glb and of the animation files (a blend's name counts as a clip; a point naming a blend does not), `invalid-clip-fade` reports a per-clip `fade` below 0 or not a number, and `invalid-blend`, `blend-name-collides-with-clip`, `blend-thresholds-not-increasing` (two points at one threshold) and the warnings `blend-point-one-shot`, `blend-points-out-of-order` and `blend-clip-override-ignored` (a blend's `clips` entry sets more than its `fade`) check its blends, and `invalid-layer`, `missing-layer-bone` and `missing-clip` its layers, on the prefab and again only on an instance that changes them (`clips`, `blends`, `layers`, `initialClip`, `animationFiles` or the Model's `src`; the fades again only for `clips`, the blends' shapes only for `blends`, the layers' only for `layers`, the animation files only for `animationFiles` or `src`).
- **Lights.** The Ambient Light of a 3D scene drives one `THREE.AmbientLight` the Game owns (`render.lighting.ambient` and `game.lighting.ambient`, full white by default). `Sun` is a directional light: `direction` `[x, y, z]` in world space (default `[-1, -2, -1]`), `color`, `intensity`. `PointLight` shines from its entity plus `offsetX/Y/Z`: `color`, `intensity`, `distance` (0 = unlimited), `decay` (default 2). `SpotLight` is a cone of light from the same place (the entity plus `offsetX/Y/Z`) with the same `color`, `intensity`, `distance` and `decay`, aimed along `direction` and bounded by `angle` and `penumbra`: `angle` is the cone's half-angle in **degrees**, 1 to 89 (default 30), `penumbra` softens the cone's edge from 0 to 1 without widening it (default 0.2), and `direction` is a vector `[x, y, z]` in the entity's **local** frame (default `[0, -1, 0]`, straight down), so the cone moves, turns and scales with its entity; a zero or unreadable direction keeps the last good one, and `validate_project` reports such a `direction`, an `angle` outside 1..89 or a `penumbra` outside 0..1 as `invalid-spot-param`. The three of them cast scene-scoped shadows by default, create nothing in a 2D scene, follow their props live and leave with their entity (a spot's three light and its target both hang under the entity's node). three's lights are physically based: a point light of intensity 1 is dim, so a scene tunes intensities (the third-person demo uses 2.2 for the Sun and 14 for each torch).
- **Environment Light.** `render.lighting.environment` (issue #447) lights a 3D scene's models from every side and gives metal and glossy surfaces something to reflect, sharper or blurrier by their roughness. `{}` is a neutral indoor room that needs no file; `image` is an equirectangular image of the project (twice as wide as tall, in any format a texture takes; `.hdr` and `.ktx2` are not among them), and `intensity` goes from 0 to 4 (default 1): `"lighting": { "ambient": { "intensity": 0.4 }, "environment": { "image": "src/art/courtyard.jpg", "intensity": 1.5 } }`. `game.lighting.environment` reads `{ image, intensity }`, or null without one, and `game.lighting.environment = { intensity: 0.5 }` changes the intensity live, so a `game.time.tween` can fade it; the image is fixed when the scene loads, and a scene that declares no environment stays without one. It adds to the Ambient Light, which is full white unless the scene lowers it, and to every other light. It casts no shadow, draws no background and reaches only standard and physical materials (every primitive `Model` and most glTF files), not Lambert, Phong or unlit ones, nor a `Model` with `matte: true`. It is off by default, and a scene without it builds and draws nothing more. The image counts for Assets Ready. If it fails to load, the scene draws without it after the usual warning, and `validate_project` reports a missing one as `missing-texture`. It is freed with its scene (see [`game.assets`](#gameassets-textures-preload-and-assets-ready)), and a scene that replaces another with the same image, a restart included, keeps it.
- **Fog.** `render.lighting.fog` (issue #476, ADR 0075) makes what a 3D scene draws, models, ground and particles, fade into one color with its distance from the camera. A `linear` one, the default, starts `near` world units away and is full at `far` (20 and 100 by default), so trees fade into the dark from 20 units on with `"lighting": { "fog": { "color": "#0a0c14", "near": 20, "far": 60 } }`. An `exponential` one thickens from the camera on by its `density`, from 0 to 1 (default 0.02): `{ "kind": "exponential", "density": 0.05 }`. Without a `color` it has the scene's background color, so the horizon shows no line. `"fog": {}` takes every default. What is drawn with additive blending, such as the particles of a flame, fades towards nothing instead of towards the color. It works with and without `hdr`, with a bloom and with an ambient occlusion, whose shade fades with it. Interface pieces are HTML over the canvas and never fade, and in the editor neither do the grid, the helpers and the icons. `game.lighting.fog` reads it, with a `color` of null while it is the background's, or null without a fog. Set it to change it field by field over the current values (`game.lighting.fog = { far: 40 }`; a `color` of null goes back to the background's), to put one in any 3D scene, also one that declares none, or to take it away with null: a `game.time.tween` of `far` closes the view in. Out-of-range values are clamped and an unreadable one is ignored. Another `kind` starts from its own default numbers and keeps the color. Going on or off and another `kind` compile the scene's materials again, which may take longer than a frame; the numbers and the color do not. The next scene has what it declares. A fog a game puts on `scene.fog` through `THREE` stays as it is, and draws while the scene has none of its own. A material of the game's stays out of the fog with `fog: false`. Over something a game puts on `scene.background` that is not a color, a fog with no color of its own has the last background color the scene had. In a 2D scene it is ignored, with one warning in the console per scene. `validate_project` reports a number out of its range, a `far` that is not beyond `near`, counting the default of the one left out, and a number of the other kind of fog.
- **Sky.** `render.lighting.sky` (issue #481, ADR 0077) shows an image where a 3D scene draws nothing: a night with stars and a moon behind the forest. It comes from one of two things, never both. `image` is an equirectangular image of the project, twice as wide as tall: `"lighting": { "sky": { "image": "src/art/night.jpg", "rotation": 90 } }`. `faces` are the six images of a cube map, square and all of the same size, in this order: +x, -x, +y, -y, +z, -z, which is the order of the files usually named `px`, `nx`, `py`, `ny`, `pz` and `nz`. They show as three shows them, unmirrored from the inside, so the +x image is seen looking toward −x and the -x one looking toward +x; the other four are where their names say. `rotation` turns the sky around the vertical axis, in degrees and with no limits (default 0), the way an entity's rotation about y does: a positive one takes what is ahead to the left. Not turned, the middle of an equirectangular image is toward +x, and a rotation of 90 takes it to −z, where the default camera looks. `intensity`, from 0 to 4 (default 1), makes it brighter or darker. It turns with the camera and never moves with it, a fog does not cover it, and it works with and without `hdr` and with an exposure. It lights nothing: the Environment Light is another field, with an image of its own, and neither turns the other on nor follows the other's rotation; an image both name loads once. `game.lighting.sky` reads `{ image, faces, rotation, intensity }`, with its images as they were written and null in the one of the two it does not come from, or null without a sky. Set it to change it field by field over the current values (`game.lighting.sky = { rotation: 45 }`; an `image` takes the place of the `faces` and the other way round, also in a copy of the sky that was read), to put one in any 3D scene, also one that declares none, or to take it away with null. A number out of range is clamped, and what cannot be read is ignored, `faces` that are not six images included. The rotation and the intensity load nothing, so a game can change them every frame. The scene's background color shows until every image arrived, also when a game changes them live, and stays if one fails or if the six are not square and of the same size, with a warning in the console; a fog with no color of its own keeps having that color. The images count for Assets Ready, those a game sets from the next frame on, and are freed with their scene (see [`game.assets`](#gameassets-textures-preload-and-assets-ready)), and a scene that replaces another with the same sky, a restart included, keeps it. In a 2D scene it is ignored, with one warning in the console per scene.
- **Particles.** `ParticleEmitter3D` emits dust, sparks, smoke or flames that always face the camera (see [Particles in 3D scenes](#particles-in-3d-scenes)).
- **`game.worldToScreen(point)`.** `{ x, y, z? }` in logical coordinates to canvas CSS pixels inside the letterbox, or `null` when a perspective camera cannot see the point (behind its near plane). Anchored Pieces and spatial audio go through the same projection: in 3D a piece behind the camera is hidden, and sounds pan by where they land on screen and attenuate by the 3D distance from the camera, or from `game.audio.listener` when the game chose an entity.
- **Picking.** A click in a 3D scene casts a ray through the letterboxed point against every live `Model` (a glTF still loading is skipped) and resolves `PointerPick` with the nearest hit's entity and its world-space point (`point.z`). With no hit the entity is `null` and the point is where the ray meets the ground plane y = 0; a ray at the sky yields no pick.
- **Assets.** `game.assets.model(uri)` returns a `ModelHandle` at once: `root` is empty until the file settles, then holds your own clone of the cached glTF (skinned meshes cloned with `SkeletonUtils.clone`), `animations` its clips, `settled` resolves `'loaded'` or `'failed'`. One backend load per URL for the Game's life; `status` counts models with textures, `preload` routes `.glb`/`.gltf` to them, `modelGeometry(url)` gives a loaded file's triangles where they are drawn (`{ vertices, indices, bounds }`, shared; null until it settles), `GameOptions.models` replaces the real `GLTFLoader` backend (`ModelBackend { load(url) }`) for a project's own tests. Only a `.glb`, or a `.gltf` with every buffer and image embedded as a `data:` uri, works in the editor (which serves each file from a `blob:` url) and in a built project (which hashes every art file's name): a `.gltf` that points at an external `.bin` or textures loads empty there, and `validate_project` warns (`gltf-external-resource`).
- **Simulation.** A 3D scene gets one Rapier world (ADR 0028, `@dimforge/rapier3d-deterministic-compat` 0.21.0), stepped once per Simulation Step after every component's `onUpdate`. `simulation: { gravity: [x, y, z] }` in the scene sets its gravity (default `[0, -9.81, 0]`; a `simulation` block in a 2D scene is an error, `invalid-scene-simulation`). Rapier is imported dynamically by the first 3D scene that loads, counts as a pending asset (`game.assets.ready()` and `game.ready()` of a Game with a live 3D scene wait for it, and `game.ready()` rejects naming the package if it fails), and a 2D project never loads it. Steps taken while it loads run every component update and skip only the physics. `GameOptions.physics` replaces the import for a project's own tests.
- **Collider.** `shape` (`'box'`, `'sphere'`, `'capsule'`, `'cylinder'`, `'mesh'`, `'hull'`), `size` (a box's full extents), `radius`, `height` (a capsule's or cylinder's end-to-end height), `offset` (in the entity's local frame), `sensor`, `layer`, `collidesWith`, `passesThrough` (the layers a solid body goes through, [see above](#new-in-0410-characters-that-go-through-each-other)), `friction`, `restitution`, `enabled` (whether the entity has its body, [see above](#new-in-0410-turn-the-body-of-an-entity-off-and-on-again)). Alone on an entity it is a fixed wall or floor, created at the entity's position and rotation and scaled by its `scale` (box size and capsule and cylinder height per axis, a sphere's radius by the largest axis, a capsule's or cylinder's by the larger of x and z); moving the entity later does not move it. A capsule's `height` is at least twice its radius (a shorter one would be a taller sphere). A `mesh` and a `hull` take their shape from the glb of the `Model` on the same entity (ADR 0070), where it is drawn and in its built pose, and read no size: `mesh` is its triangles, for the fixed things and the sensors of the level, never beside a `RigidBody`; `hull` is its convex hull, for something that moves. Their body appears when the file arrives, so await `game.assets.ready()` before the first step, or `game.assets.preload([...])` before a `loadScene` during play: until then a character falls through that level. A `mesh` is a surface with no inside, so what is all within it touches nothing, and a character that starts with its centre already past a face has no assured way out of it; use a `hull` or a simple shape for something solid. Changing the `Model`'s `src` later does not build the body again. `shapes` adds shapes to the same body (ADR 0072), so a table is one entity: each is a `'box'`, a `'sphere'`, a `'capsule'` or a `'cylinder'` with its own `size`, `radius`, `height`, `offset` and `rotation` (degrees, order XYZ), never a `mesh` or a `hull`, which are only for the Collider's own shape. A field left out is a new Collider's. They share everything else with the Collider, and split the `mass` of the `RigidBody` by their volume. The entity's `scale` moves an extra shape along the entity's axes and sizes it along its own, so a turned one is never sheared, unlike the drawing. A kinematic body walks with the Collider's own shape alone: the extra ones go with it, solid or sensor to everything else, but do not stop its walk, hold it up or push it out of a wall. A `passesThrough` counts for every shape. `colliderShapes(collider)` returns them all at scale (`{ own, extras }`; `own` is null for a `mesh` or a `hull`, and for an `offset` that is not three finite numbers). `validate_project` reports `invalid-collider-param` for an unknown shape, a non-positive dimension, a radius or height under 0.01, a capsule shorter than twice its radius, an `offset` that is not three finite numbers, a friction or restitution outside 0 to 1, a `mesh` beside a `RigidBody`, a `mesh` or `hull` with no `Model` with a `src`, and an extra shape that breaks these rules, at its place in the list from 0 (`Collider.shapes[1].radius`); at runtime such a Collider creates no body and warns once, naming the bad extra shape, and so does one whose file fails, is damaged or gives a shape Rapier cannot make, such as a flat hull, saying why. It reports a bad `layer`, mask or `passesThrough` too, but those do not stop the body, which is created with no warning: an entry that is no layer names nothing, and a value that is not a list names none.
- **RigidBody.** `type` (`'dynamic'` or `'kinematic'`), `mass`, `gravityScale`, `linearDamping`, `angularDamping`, `lockRotations`, `velocity` (initial). It needs a `Collider` on the same entity (`rigid-body-without-collider`). A dynamic body is Rapier's: the engine writes the entity's position and rotation from it after every step; `linearVelocity` (get and set) and `applyImpulse` are its public API (`grounded` is always false on it). A kinematic body is a character: each step it moves through Rapier's character controller by `desiredVelocity` (`{ x, z }`, set by a motor), whatever `displace({ x, z })` asked for since the last step (world units, added up, used once; an Animator's root motion moves it through it, ADR 0046) and its own vertical velocity under gravity, climbs steps up to `stepHeight`, stands on slopes up to `maxSlope` degrees and slides down steeper ones, sticks to the ground within `snapDistance` and rests 0.02 above it (ADR 0057), gets out of a wall it overlaps while it stands still (ADR 0069), pushes dynamic bodies, ignores sensors and the bodies it goes through (`passesThrough`), and `jump(speed)` launches it while `grounded` and reports whether it did. Setting its entity's position teleports it, with no fall speed left. `validate_project` reports a `type` outside its options, a number outside its range or a `velocity` that is not three numbers as `invalid-rigid-body-param`; at runtime such a body is not created and one warning says why. `CharacterMotor` (`@waica/behaviors`) is the stock motor: `speed`, `jumpSpeed`, `turnSpeed` and five move and jump action names (the run, dodge and attack ones are under Character), walking by default on the world axes (`relativeTo: 'world'`; `-z` is forward, diagonals at the cardinal speed), consuming the jump press only when it jumped; `character-motor-without-body` reports one without a kinematic `RigidBody` and a `Collider`, and `invalid-character-motor-param` a param outside the range its spec declares.
- **Character.** A 3D character faces where it walks by turning, not by directional clips or flips (issue #166): each step it has a non-zero desired velocity, `CharacterMotor` turns the entity's yaw toward it through `turnYawToward(node, dirX, dirZ, turnSpeed, dt)` (`@waica/behaviors`; the target yaw is `atan2(dirX, dirZ)`, so a glTF's +z front leads; the shortest arc, at most `turnSpeed` degrees per second), and with no input, or a `speed` of 0, the yaw holds. `turnSpeed` defaults to 540 (about a third of a second for a U-turn), `0` snaps, and the kinematic body is unaffected: it keeps the rotation it spawned with, so give a turning character a `Collider` that looks the same from every side — a capsule or a sphere with no x/z `offset` — or the model and a box or offset collider disagree about where it ends. The `character` role (`CHARACTER_ROLE`, `CHARACTER_STATE_GRAPH`, `characterUpdate`) is the 3D counterpart of `player`: `idle`, `walk`, `jump` and `fall` on the signals its update emits by reading the kinematic `RigidBody` — `land` plus `move` (planar speed above 0.1 u/s) or `stop` on the ground, `rise` or `fall` in the air once it has vertical speed (air with none — the spawn, the steps while Rapier loads, the step after a teleport — reports nothing) — while the motor keeps reading the input itself; an `Animator` beside the machine plays each state's clip (a per-state `clip` maps `idle` to a pack's `Idle`). Since issue #181 the motor also walks relative to the Orbit Camera (`relativeTo: 'camera'`), runs (`runAction`, `runSpeed` on the ground) and rolls (`dodgeAction`: `dodgeDuration` seconds at `dodgeSpeed` along the input or the facing, facing that way from the roll's first step, so a dodge clip's root motion follows it (issue #207), opening a beside Health's invulnerability without the blink, then `dodgeCooldown`), and the role adds `run`, `roll`, `attack` (on a press of the motor's `attackAction` beside a `MeleeAttack`, striking once at 40 % of its clip and back to `idle` on `clip:end`) and `die` (on a Health death; beside a `Respawnable`, a fade out, the respawn with full health and a fade in). Every step it runs, in the air and rolling too, the role writes the body's planar speed to a beside Animator's `speed` parameter (`setParam`), which a blend like the third-person Knight's `Locomotion` reads (issue #205); the `enemy` role does the same after each of its states' steps. A project registers it with `defineRole('character', CHARACTER_ROLE)` in `src/roles/character.ts`; `validate_project` recognizes a `@waica/behaviors` role passed by reference there, so its states report no `no-state-code`. When `Chaser` and `Checkpoint` must find the character, register it under `player` instead, as the third-person archetype's bundle does: `isPlayer` reads only the `player` role, and `defineRole` merges over a role already registered under that name, such as a 2D archetype's `player`.
- **Contacts and sensors.** Components on an entity with a solid `Collider` get `onBodyContact({ entity, other, normal, point })` once per step for each entity they touch, the normal pointing from the entity to the other; kinematic bodies included, so a character hears the floor and the walls it touches. Two entities of several shapes (ADR 0072) are told about each other once per step too, by this and by `onCollide`, however many of their shapes touch. A `Collider{ sensor: true }` is the 3D `Hitbox`: it fires `onCollide(other)` every step it overlaps another collider, on each side whose `collidesWith` names the other's `layer` (ADR 0016); a solid collider is told only if it declares its own mask, and a sensor with the default mask (`['*']`) is not told about fixed solid colliders (the level's walls and floors), as a Hitbox never sees a Solid — a mask naming their layer still is. Two solid bodies that go through each other (`passesThrough`) get no `onBodyContact`, and are told by `onCollide` while they overlap, each side as its own declared mask says.
- **Queries.** `game.query` gains 3D forms told apart by argument shape: `ray(origin, direction, maxDistance, filter?)` returns the first solid collider (`{ entity, collider, distance, point, normal }`, sensors never block it), `area({ shape: 'box', center, size, yaw? } | { shape: 'sphere', center, radius }, filter?)` and `point(at, filter?)` return the entities whose sensor colliders intersect or contain them (an `area` volume with `colliders: 'all'` reads solid colliders too, and a box turns by `yaw` degrees about +y — how a 3D `MeleeAttack` finds its targets), `nearest(at, filter?)` the closest transform with `z`, and `cast(volume, direction, maxDistance, filter?)` sweeps a box or sphere `volume` through the solid colliders and returns the first it meets as `ray` does (a volume that starts inside one meets it at distance 0; issue #208). The filter object is the 2D one; its `where` runs after Rapier has answered, so it may throw or change the scene, and `area` answers `[]` for a volume that is not a finite box or sphere. A form in the other space's scene throws an error naming the space. Rapier updates what queries read inside the step, so the engine refreshes it when bodies came or went.
- **Navigation.** A 3D `Chaser` or `Patrol` (`@waica/behaviors`) walks to its goal along a Route (ADR 0038): straight while the line is clear, otherwise around the fixed level over a Navigation Grid of 0.5 m cells on the ground plane. The default planner samples a cell with `game.query.cast` when a plan first asks for it. A `MovingPlatform` is not ground in either planner; only the single-floor planner considers it for clearance. Sensors and Colliders with a `RigidBody` are ignored. A cell is walkable where its ground is no steeper than the mover's `RigidBody.maxSlope` and its own `Collider` fits above it, and two cells connect when their grounds are a `stepHeight` apart (plus the slope's rise), so an enemy climbs the steps and ramps its controller climbs and walks around the rest. It plans again every 15 steps, or at once when the goal moves a unit or the mover comes back to its Route after steps away; a goal out of reach takes it to the nearest point it can reach. The level counts with every shape of its Colliders, so a cell under a table is walkable for who fits; the mover is measured by its Collider's own shape alone, the one it walks with (ADR 0072). Nothing is baked: the grid is built from the live scene for each plan. `buildNavigationGrid3d`, `navigationAgentOf`, `planRoute3d` and `Route3d` are exported for a project's own movers, with `feetOf` for a goal's height: a Route's goal is where feet stand. See [3D navigation](../behaviors/README.md#3d-navigation) for stacked floors (`multiFloor`) and planning limits.
- **Parenting.** A child hangs from its parent or, with `bone`, from a node of its parent's glTF `Model`, which carries it through every clip (see [Entity parenting](#entity-parenting)). Its fixed `Collider` follows it; a child with a `RigidBody` is left to Rapier, and `validate_project` warns `parented-rigid-body`.
- **Runtime Snapshot.** `space`, `view` (`{ kind: 'orthographic', position, zoom }`, plus `drawn` in a [pixel-perfect](#pixel-perfect-2d-scenes) scene, or `{ kind: 'perspective', position, target, fov }`, plus `follow`, `yaw`, `pitch`, `distance` and `distanceActual` for an Orbit Camera) and, in a 3D scene, `lighting.sun[]`, `lighting.pointLights[]`, `lighting.spotLights[]` (`[]` without a spot), `lighting.environment` (`{ image, intensity }` as it is now, or null), `lighting.fog` (`{ kind, color, near, far }` or `{ kind, color, density }` as it is now, or null) and `lighting.sky` (`{ image, faces, rotation, intensity }` as it is now, or null; a 2D scene has none of them), and `physics: { state: 'loading' | 'ready' | 'failed', gravity, bodies: [{ entity, id, type: 'fixed' | 'dynamic' | 'kinematic', velocity, grounded }] }` (bodies in spawn order, never filtered; a `cylinder`, a `mesh` and a `hull` add their `shape`, and a body of several shapes adds `shapes`, the names of the extra ones). A Collider that has no body is listed, with the reason in `noBody`, only when it is a `mesh` or a `hull`: its file is still loading, failed or cannot be used, there is no `Model` with a file beside it, or it is a `mesh` beside a `RigidBody`. One turned off with `enabled` is not listed. One refused for its params, such as a bad size or a bad extra shape, only warns.
- **Editor.** A 3D scene is edited through the Editor Camera (ADR 0030): in edit mode the viewport draws, picks and projects through an editor-owned perspective camera set with `game.cameraRig.setViewCamera(camera)` (`game.camera` returns it while set; `game.cameraRig.sceneCamera` keeps the one the JSON places; `null` restores it; a 2D scene ignores it with a warning). It starts at the scene camera's pose, orbits (middle button or Alt+left), pans (right button or Shift+middle), zooms (wheel), steps with the arrows, Shift+arrows, `+` and `-` on the focused viewport, frames the selection with `F`, and is remembered per scene; Play draws through the scene camera. A click picks through `raycastPick` (Models, and the icons of Suns, PointLights, SpotLights, meshless entities and the scene camera); `TransformControls` move, rotate and scale the selection (W, E, R; World or Local; Ctrl snaps to per-user steps), one undo per drag; a prefab drops where the ray meets a Model or the ground. The copies of a `Model` are painted (issue #489): select it, press **Paint copies** in its **Copies** card and drag over the ground or over another Model. A circle under the pointer shows how wide the brush is, and each copy rests, by the model's origin, on what the camera sees there, so orbit to reach behind something. **Erase copies** takes away the ones that stand within the brush's radius of the point under the pointer, height included, so a copy left in the air, as when the model it stood on is gone, needs a wider brush, and **Remove all copies** all of them, which brings the one model back. The card has the brush's radius in metres, how many copies go in a square metre, which is also how far apart they stay from each other and from the ones that were there, and how much each may be turned and resized by chance; none of that is saved in the scene. While one of the two is on, a left drag paints or erases instead of selecting and the gizmo is let go; Alt+drag, the other mouse buttons and a finger navigate as ever. It goes off when pressed again, when the selection changes and when the `Model` stops taking copies. A stroke is seen as it goes and is one undo. A `Model` with a skeleton, with an `Animator` beside it or with copies that cannot be read has no brush, and the card says why; the editor looks for the skeleton in the project's own files, so for a `waica:` or `https:` one it offers the brush and the engine warns that it draws no copy. The Prefab Stage has no brush. An XZ grid and the helpers (the camera's frustum, each Sun's direction, each PointLight's range, each SpotLight's cone, each Collider's shapes) draw in edit mode only. The inspector edits X/Y/Z, rotation and scale and a perspective camera's position, target and fov, and the Animator's clip fields list the glb's clips, read by `glbClipNames(bytes)`, and the Animator's own blends; its card edits each clip's `fade` and the `blends` (renaming a blend rewrites the `initialClip`, the `clips` key and the states' `clip` that name it), and a blend's slider previews it on the selected entity's live Animator in edit mode through `previewStep`, writing nothing, as the card's **Preview clip** does for one of the glb's clips (played over and over). In a 3D archetype the editor's New prefab writes the same 3D set as `scaffold_prefab`, the "+ behaviour…" picker offers only the components that run in the edited scene's space, and a prefab opens on a 3D Prefab Stage (ADR 0052): alone at the origin of a 3D scene, framed by the Editor Camera once its Model has a size, over the grid, with its collider's and lights' helpers and no gizmo or scene camera, shaded by a key light while it brings no light of its own, its blends and clips previewed on it.

### Hinged doors in 3D

A hinge constrains a dynamic `RigidBody` with unlocked rotation and a solid
`Collider` to swing about one axis. Characters and thrown bodies can push the
leaf. The scripted `Door` behavior is unchanged. For a two-unit-wide leaf whose
origin is at its center, this puts the hinge on its left edge:

```json
{
  "type": "RigidBody",
  "props": {
    "hingeEnabled": true,
    "hingePivot": [-1, 0, 0],
    "hingeAxis": [0, 1, 0],
    "hingeLimits": true,
    "hingeMinAngle": -110,
    "hingeMaxAngle": 110,
    "hingeReturn": true,
    "hingeReturnAngle": 0,
    "hingeStiffness": 20,
    "hingeDamping": 8
  }
}
```

- **Pivot and axis** are local to the physics body. The pivot is measured in
  physics units from the body origin, not multiplied by the entity's scale;
  it defaults to `[0, 0, 0]`. The nonzero axis is normalized and defaults to
  `[0, 1, 0]`. The leaf waits at its scene pose without gravity or collisions
  until the hinge can mount. The relative pose at the first mount defines zero
  and stays the reference if either body is rebuilt. Positive angles turn by
  the right-hand rule about the axis.
- **Target.** Omit `hingeTarget` or set it to `null` for a world anchor. For a
  frame with its own body (for example, a fixed `Collider`), enter the exact
  entity name. The leaf looks among its prefab instance's root and children
  first, then in the whole scene if there is no local match. The match must be
  unique and cannot be the leaf itself. An invalid target does not become a
  world anchor. Clearing the inspector field writes `null`, overriding even a
  prefab's named target; resetting the field inherits it again. The joint
  disables contacts between its endpoints; the leaf still collides with
  everything else. A frame must not follow the leaf via parenting if it is
  meant to hold the leaf in place. A number or boolean target is rejected by
  the engine and `validate_project`; the inspector displays it as blank. To
  fix it, enter the name again or clear the field for a world anchor. If more
  than one entity matches, the hinge does not mount. Removing an ambiguous
  match can leave the hinge unmounted until a body is added or removed; give
  the frame a unique name instead.
- **Limits and return** are separately opt-in. Angles are signed degrees in
  `[-180, 180]`; the minimum cannot exceed the maximum. A return angle must
  be within any enabled limits. Stiffness controls how hard the spring pulls;
  damping controls how it settles. Without return, the leaf is free to stay open.
  Limits are physical constraints, so a hard impact can briefly overshoot them.
- **Closing against a character.** With the character standing still in the
  tested doorway, the existing solid contact holds the returning leaf partly
  open without carrying the character. The leaf closes after the obstruction
  is removed. There is no special door safety or reopening rule.
- **Inspection and Save.** `inspect_runtime` reports the mounted leaf's measured
  `physics.bodies[].hingeAngle`, not its return setting. A Save keeps the angle
  and speed about the hinge relative to its anchor: the ones a load left waiting
  if the joint is not mounted yet, and zero if there are none. Loading puts that swing back at the anchor's current pose, waiting
  for either endpoint if needed. A Save does not keep an arbitrary body pose,
  the other body's momentum or the solver cache. Several interconnected hinges
  are not restored as a single mechanism. Use unique paths: only the first
  entity at a path with a Save hook participates, even if its hinge has not mounted.
- **Changing a hinge from code.** Whether a body has a hinge, and so whether it
  takes part in a Save, is read once, when its entity is ready: turning
  `hingeEnabled` on or off afterwards is not supported. The other hinge fields
  are read when the joint mounts; a hinge given another `hingeTarget` measures
  its pivot and its zero again on the new one.

### Ball joints and chains in 3D

Set `hingeEnabled: true` and `hingeType: "ball"` on a dynamic `RigidBody`
with a solid `Collider` and unlocked rotations. The default `hingeType` is
`"hinge"`. Each body can declare one joint. A ball joint holds two bodies at
one point but lets them turn in every direction. It shares the hinge's local,
unscaled `hingePivot` and exact-name `hingeTarget` (`null` or omitted means the
world). Rapier 0.21 has no native angular stop for a ball joint; the hinge's
axis, limits and return settings do not apply.

For example, a hanging lamp can be two entities in a 3D scene, with the lower
link targeting the one above it. Listing the lower link first is fine:

```json
[
  {
    "name": "Lamp", "position": [0, 2, 0],
    "components": [
      { "type": "Collider", "props": { "size": [0.4, 1, 0.4] } },
      { "type": "RigidBody", "props": { "hingeEnabled": true, "hingeType": "ball", "hingePivot": [0, 0.5, 0], "hingeTarget": "Link", "angularDamping": 2 } }
    ]
  },
  {
    "name": "Link", "position": [0, 3, 0],
    "components": [
      { "type": "Collider", "props": { "size": [0.15, 1, 0.15] } },
      { "type": "RigidBody", "props": { "hingeEnabled": true, "hingeType": "ball", "hingePivot": [0, 0.5, 0], "angularDamping": 2 } }
    ]
  }
]
```

The joints mount from the support outward. A link waits at its scene pose
without gravity or collisions until its support exists and, if that support
also hangs, until its joint is mounted. If simulation has already moved its
support, the late link is placed at the support's current pivot before physics
can pull on it. Joined neighbours do not collide with each other; unrelated
bodies still can. `validate_project` reports loops of targets in a branch with
a ball joint: they cannot mount. Keep the enabled flag and joint type fixed
once the body is ready.

A Save keeps each ball link's world position, rotation and both velocities,
including state still waiting for a joint after a load. It puts that state
back before simulation without changing the joint's local attachment points.
If a link arrives after its support has already simulated, it keeps its saved
rotation and velocities but is translated to meet that support.
A mixed chain saves each body by its own rule: a hinge stores only its relative
swing, and a support without a joint keeps no physics state. If that support
has moved, it may pull the restored links into place on the next step. So may
a hinge that arrives late under a ball link that has already swung, or a hinge
listed before the ball link that holds it. For a chain that has to load as it
was saved, make every link a ball joint. The solver's cache is not part of the
Save. Ball links do not report a `hingeAngle`.

### Ragdolls in 3D

Add `Ragdoll` to a character with a skinned `Model`, `Animator`, solid
`Collider` and kinematic `RigidBody`. The third-person archetype registers it;
other 3D registries can import and register `Ragdoll` from `@waica/engine`.
Nothing goes limp by default. Call `entity.get(Ragdoll)?.goLimp()` once the rig
and physics are ready, and `entity.get(Ragdoll)?.recover()` to hand control back
to animation. Both return whether they changed the character.

Author the setup in the scene or prefab JSON, not in the Inspector. Use the
stock Knight preset (no `boneMaps` entry needed):

```json
{ "type": "Ragdoll", "props": { "preset": "waica:tp-knight" } }
```

Or author capsules for your own rig, for example:

```json
{
  "type": "Ragdoll",
  "props": {
    "bones": [
      { "bone": "hips", "radius": 0.18, "height": 0.44 },
      { "bone": "chest", "radius": 0.16, "height": 0.40 }
    ]
  }
}
```

`height` is the full length including both ends. Sizes are in character units
and scaled by the largest magnitude of the entity's world scale. Use 2–64
entries to make at least one joint; all other entries must descend from one
selected root, such as `hips`. The
radius must be at least `0.001` and the height between twice the radius and
`1000`, both before and after scaling. List order is not hierarchy order. A capsule points along the bone's segment and joins its
nearest selected ancestor at the bone pivot; omitted bones keep their local
pose. The character's `RigidBody.mass` is divided equally. Missing, ambiguous
or repeated joints, disconnected roots, invalid sizes and an out-of-range
mass share refuse the whole handoff. `validate_project` reports these as
`invalid-ragdoll` against the effective setup, including instance overrides.

While limp, the capsules replace the walking Collider and respond as dynamic
bodies. Walk and jump requests do not move them. The entity keeps its facing
and follows the root bone with the original offset subtracted, so cameras and
scripts follow the fall. Clip and layer requests cannot replace the paused
mix; an animation file change interrupted by the handoff does not rebuild it
unless a new file selection is made after recovery. Recovery restores the
paused clip and layers and seeks ground below the root without its own limbs.
Removing the Ragdoll, Animator, Collider or RigidBody, or destroying the
character, removes all its limbs and joints.

**Limits.** The spherical joints have no angular stops in Rapier 0.21. Joined
neighbours do not collide, but other limbs can touch each other and can bend
farther than real limbs. Prefer uniform scale for a rig that must match its
capsules closely. `recover()` restores an upright body at the root's landing
site even if an overhang leaves too little headroom, or a wall stands closer
than the walking Collider is wide. It does not search for another place; normal
character collision handling takes over there: a character that walks at that
wall at once stays inside it, and is moved out when it stops. If no walkable
support is found below the root, normal falling resumes.

A Save stores no ragdoll state, limb pose, velocity or fall location. Loading a
named scene puts the character back as in a normal scene load. An unnamed Save
keeps the live scene and returns any limp characters to animation before
restoring ordinary saved progress. Neither load leaves ragdoll bodies behind.

### Turning clips

Set `clips.<name>.rootTurn: true` (or check **root turn** in the editor) to transfer the root's twist about the entity's +Y axis. It uses the same `rootBone` as `rootMotion` but does not need a position track or `rootMotion: true`. Before blending, the Animator removes only the twist since the clip's first sample, leaving its initial facing offset and the root's tilt in the pose. A 90° turn clip leaves the entity facing 90° from where it started. The transferred turn does not reset at a loop boundary or when switching clips; a new clip still brings its own authored pose. If a clip also travels, its travel is adjusted by the twist already transferred, so a turn followed by forward travel does not turn the travel twice. Layers contribute no entity movement or turn, and previews move or turn no entity.

After all component updates, the clip adds a turn around world +Y to the facing left by the controller. Use turning clips where the controller does not also set facing. Kinematic travel still goes through the character controller before physics. An entity with a fixed Collider can also turn visually, without the Animator writing to its Rapier body. A dynamic body keeps the facing physics gives it, asleep or awake: the clip's turn is taken out of the pose and not added anywhere, and the Animator warns once. The `rootTurnRadians` reported by `inspect_runtime` is what the clips asked for on the last Simulation Step, not a measurement of what turned.

- A turn changes entity facing like a controller's turn; it neither changes Rapier's rotation handling nor sweeps a long Collider's arc next to a wall.
- A sampled interval spanning half a revolution or more can report the short-way turn instead of the authored turn.
- The turn is read from the `rootBone` alone. Travel keyed on a joint above it stays in the pose and is turned again with the entity.
- An entity mirrored with a negative scale turns to the other side than its clip, and a root joint that rests away from the entity's origin swings around it instead of turning in place.
- An edit-time preview turns no entity, so it draws the travel a `rootTurn` clip keeps in the pose along the clip's first facing.
- Animated ancestor tilts are not sampled for extraction; bake the intended travel and turn onto the selected joint under a stable ancestor frame.
- Non-uniform scale above the root can distort the pose when moving a turn from the joint to the entity; bake the scale into the rig if the exact pose matters.
- At an exact 180° inversion about a horizontal axis the vertical twist is not unique.
- Non-finite rotation keys are not handled specially.

### Lighter versions of a glb

A lighter version is a glb like any other, made once and saved beside the first (issue #487, ADR 0082). [glTF Transform](https://gltf-transform.dev), a free command line tool, makes one that keeps a tenth of the shape's detail:

```sh
npx @gltf-transform/cli@4.5.1 simplify oak.glb src/art/oak-far.glb --ratio 0.1 --error 0.01
```

`--ratio` is how much to keep, from 0 to 1, and `--error` how far the shape may move, as a part of its size: when it runs into that limit it stops before the ratio, so raise it for a lighter file. Look at the result from the distance it takes over at, not from near. It suits a trunk, a rock or a building. Loose leaves and blades of grass get little simpler that way, because no two of them touch: for those, export a version with fewer and larger ones. Then name the file in `lighter`, in the inspector or in the scene file. Each version is another file to download and to keep in memory.

### Compressed glb files

A glb can hold its shapes compressed with Draco or with Meshopt (issue #477, ADR 0076) and its textures with KTX2 (issue #483, ADR 0079), alone or both at once, and the engine loads it as any other. [glTF Transform](https://gltf-transform.dev), a free command line tool, does all of it. For the shapes, with either:

```sh
npx @gltf-transform/cli@4.5.1 draco wall.glb src/art/wall.glb
npx @gltf-transform/cli@4.5.1 meshopt knight.glb src/art/knight.glb
```

These are the version and the commands that the engine's tests use. Keep the original file, since what is lost does not come back, and do not use the tool's `optimize` command: it also joins and removes nodes, so a bone or a node that the project names may be gone.

What is gained with the shapes is a smaller download. On the third-person demo's own files:

| File | Plain | Draco | Meshopt |
|---|---|---|---|
| A wall | 53 KB | 21 KB | 29 KB |
| The Knight, with its clips | 623 KB | 365 KB | 324 KB |

- **Draco** compresses the shapes alone. It suits the pieces of a level, and does little for a file whose weight is in its clips or its textures. The first one a game loads also downloads the decoder, about 260 KB, so it does not pay for one or two small files. It decodes in background workers.
- **Meshopt** compresses the clips and the morph targets too, so it suits characters. Its decoder is about 26 KB and faster, and works on the page's main thread. The shapes also take less memory once loaded.

What is lost:

- **Precision.** Each vertex moves to the nearest point of a grid of 16,384 steps across its mesh: a tenth of a millimetre on a character, 6 mm on a mesh 100 m wide, where two pieces that touched may show a seam. `--quantize-position 16` makes the steps four times smaller. Normals and texture coordinates are rounded too, and with Meshopt so are the clips' keys.
- **Time**, to decode the file when it loads.
- **With Meshopt, the place of the nodes that draw a mesh.** The tool moves and scales them to fit its grid. The drawing and the skeleton stay the same, but an entity whose `bone` names one of those nodes hangs from another place. Name a bone or an empty node instead.

#### KTX2 textures

A PNG or a JPEG takes its full size in the memory of the GPU, however small its file is. A KTX2 texture stays compressed there, in a format that the player's GPU has. There are two kinds, and the tool has a command for each. Both commands need [KTX-Software](https://github.com/KhronosGroup/KTX-Software) installed, which is free too:

```sh
npx @gltf-transform/cli@4.5.1 uastc rock.glb rock-uastc.glb --slots "{normalTexture,occlusionTexture,metallicRoughnessTexture}"
npx @gltf-transform/cli@4.5.1 etc1s rock-uastc.glb src/art/rock.glb
```

The first compresses the textures that hold data, and the second the ones left, which hold color. A command for the shapes can follow, over the result.

- **UASTC suits normal maps**, and the occlusion, roughness and metalness ones: it keeps their detail. Its files are large, often more than a JPEG.
- **ETC1S suits color.** Its files are small, about what a JPEG takes, and it loses more: fine detail and smooth gradients show it first, and on a normal map it shows as blocks in the light. `--quality 255` loses the least.

What is gained is memory, and a faster upload. A texture of 2048 × 2048 with its smaller levels takes:

| | Memory of the GPU |
|---|---|
| PNG or JPEG | 22 MB |
| UASTC | 5.6 MB |
| ETC1S | 5.6 MB, or 2.8 MB on most phones when it has no transparency |

What is lost:

- **Quality**, which does not come back: keep the original file.
- **The download of the decoder**, about 640 KB, with the first such file that a game loads. It does not pay for a few small textures.
- **Time**, to decode each texture when it loads, in background workers.
- **The saving, on a GPU with none of these formats.** The textures are then decoded to plain ones: they draw the same and take what a PNG does.

Two things to watch: the sides of a texture have to be multiples of 4, which these commands see to and another tool may not, or WebGPU may not draw it; and KTX2 works only inside a glb. A loose `.ktx2` file for a sprite, the sky or the Environment Light fails to load, with a warning that says so.

#### Publishing and testing with compressed files

- **The decoders ship with the game**, its desktop build and the editor, so they work without internet. All come with three: Draco's and the one of KTX2, Basis Universal, are under the Apache License 2.0 and Meshopt's under the MIT License.
- **A site with a Content Security Policy** has to allow `'wasm-unsafe-eval'` in `script-src` for Draco or Meshopt, and `blob:` in `worker-src` for Draco. KTX2 needs `'unsafe-eval'` in `script-src`, which covers the other, and `blob:` in `worker-src`: without them a model never finishes loading, or arrives with no textures. `'unsafe-eval'` allows `eval()` in the whole site, which weakens its defense against injected scripts: a site that would rather not can leave its textures in PNG or JPEG.
- **A project's own tests that run in Node** have no `Worker`, which Draco and KTX2 need. Give them a plain file or one with Meshopt.
- **Extensions.** The engine reads those that three's `GLTFLoader` does, `KHR_meshopt_compression` among them. A file that requires another one fails to load.

### 3D shadows and migration

**Existing 3D scenes change appearance and render cost:** shadows default on, even without `render.lighting`. 2D lighting, simulation, physics and Game Time are unchanged. To restore the previous shadow-free render:

```json
{ "render": { "space": "3d", "shadows": { "quality": "off" } } }
```

`render.shadows` accepts `quality`, `filter`, `maxDistance` (world units, default 40) and `maxLights` (how many lights cast at once, 0 to 4; see **Limit of lights** below). Missing configuration means Medium quality, Soft filtering and no limit of lights.

| Quality | Sun map | PointLight map, per face | SpotLight map |
|---|---|---|---|
| `off` | no active pass/map | no active pass/map | no active pass/map |
| `low` | 1024² | 256² | 512² |
| `medium` | 2048² | 512² | 1024² |
| `high` | 4096² | 1024² | 2048² |

- **Filter:** `render.shadows.filter` is `soft` by default (five depth comparisons) or `fast` (one per map per receiving pixel). It applies to the Sun, PointLights and SpotLights on both Render Backends, including shared maps. Try `"shadows": { "quality": "medium", "filter": "fast" }` in a 3D scene's render block. Fast keeps hardware interpolation where supported; edges can look harder, especially without linearly filtered depth comparisons. `shadowRadius` has no effect in Fast. An invalid filter is reported by `validate_project` and draws as Soft. `game.shadows.filter = 'fast'` switches before the next render, even while paused, and rebuilds shadow-reading shaders once without changing map sizes or Shadow Turns. The editor's Shadow filter control also updates the viewport.
- **Participation:** `Model.castShadows` and `Model.receiveShadows` are independent booleans, both true. They apply to primitives and all cloned glTF meshes/SkinnedMeshes, including assets settling later, without changing cached resources or restarting Animator. Each Sun/PointLight/SpotLight has `castShadows: true`; disabling it leaves illumination intact. Global Off always wins.
- **Overrides:** light fields `shadowMapSize`, `shadowMaxDistance`, `shadowBias`, `shadowNormalBias`, `shadowRadius` default to `null`, inheriting scene/defaults. Explicit zero is valid for bias, normal bias and radius. Defaults: bias −0.0005, normalBias 0.02, PCF radius 1. Sizes: 256/512/1024/2048/4096; ranges: distance 0.01–1000, bias −0.1–0.1, normalBias 0–1, radius 0–8. Validation reports malformed authored values even when Off: `validate_project` reports a bad `render.shadows` field, or a `render.shadows` block in a scene that is not 3D, as `invalid-scene-render`, and a bad shadow field of a light or a `Model` as `invalid-shadow-param`. Runtime clamps finite ranges, inherits unreadable numeric overrides, and defaults unreadable booleans to true without truthy coercion. An unsupported active map raises a capacity error, never a silent downgrade; live setters retain their last valid value.
- **Two inheritance levels:** scene 2048, prefab 1024, instance 512: “Inherit scene” stores explicit `null`, resolving 2048. “Reset to the prefab's value” removes the instance override and restores 1024. Opening writes no defaults; quality/Off changes preserve overrides. Advanced controls require single selection; basic multi-selection boolean editing remains.
- **Coverage:** Sun fits the active view, including the Editor Camera, from near to `min(camera.far, shadowMaxDistance)`, with caster-depth padding and texel-stable translation, not the entity/world origin. No cascades. PointLight follows its world emission position including transformed offset. Its Euclidean shadow radius is `min(positive light.distance, shadowMaxDistance)`; unlimited lighting (`distance: 0`) still has finite shadow reach. Illumination can extend beyond that radius, including cubemap diagonals. SpotLight follows its world position (the entity plus its transformed offset) and its world direction, with **one** perspective shadow view whose field of view covers the cone (twice `angle`; `penumbra` softens inside that edge). Its shadow range is `min(positive light.distance, shadowMaxDistance)`, or `shadowMaxDistance` alone when `distance` is 0, measured as **depth along the cone's axis**, not as a radius: a receiver inside the cone but deeper than the range is lit and unshadowed, and a spot with `distance: 9` and `shadowMaxDistance: 2` shadows a receiver 1.5 along its axis and leaves one 5 along it lit. The light's `distance` and intensity are never reduced to simulate that range, so the illumination continues past it.
- **Limit of lights** (issue #458, ADR 0067): `render.shadows.maxLights` is how many PointLights and SpotLights cast a shadow at once, a whole number from 0 to 4. The others still light the scene, and cost nothing for shadows: no map drawn and none read. The Sun always casts and does not count, so 0 leaves its shadow alone; without the field there is no limit. The turns go to the lights that matter most to what the camera looks at (what it follows, or a point straight ahead of it, as far as its `target` was): the nearer, the stronger and the further-reaching, among those whose reach touches the view. Walls are not looked at. A light has to matter 25 % more to take another's turn, and a turn passes in 0.4 s of Simulation Steps, one shadow fading out and then the other in, without building a shader. `game.shadows.maxLights = 1` changes it live and `= null` clears it, for a quality menu: that builds the shaders of the lit materials once more, which took 167 ms on an integrated GPU in the benchmark's room. The scene keeps `maxLights` maps for its PointLights and as many for its SpotLights: up to 9 of the 16 textures WebGL2 gives a material, the Sun's included, so a material that uses more than 7 of its own does not fit under a limit of 4 with lights of both kinds. A shared map draws again only what moved, as every map does, and all that stands still when it passes to another light. The editor's viewport shows every shadow whatever the limit; Play follows it.
- **Live/inspection:** `game.shadows.quality`, `.filter`, `.maxDistance`, `.maxLights`, `.policy`, `.resolve(sunPointOrSpot)` expose effective settings, and `.isCasting(sunPointOrSpot)` says whether a light casts now. Changes apply before the next render, even paused/editing. Snapshot `lighting.shadows` and each light's `shadows` (a spot's in `lighting.spotLights[]`, with its world `position`, unit `direction`, `angle` and `penumbra`) distinguish effective and requested nullable values: `enabled` says that the light may cast and `casting` that it does now, which differ only under a `maxLights`. Selected-light helpers are read-only, under the existing toggle, never in Play/game captures.
- **Cost/lifetime:** PointLight can add six shadow views and a SpotLight one; the third-person demo's Sun, four torches and courtyard spot would add 26, and its `maxLights: 2` leaves 13 at most. Nothing limits the lights of a scene that sets no `maxLights`, and there is no FPS-based degradation or universal FPS promise. Off/destruction releases obsolete targets; resize retires GPU storage through native `RenderTarget.setSize` without disposing active cached nodes. Moving camera/light or changing bias/radius does not allocate targets per frame. Real renderer counters, not scene-material counts, test retained resources.
- **What is drawn again** (issue #549, ADR 0090): once in each frame the engine compares what casts with what it was (world matrix, geometry, instances, materials and textures), and each face of a map (one, or a PointLight's six) is drawn only as far as that asks: not at all when nothing it sees changed or moves; what moves alone, over a copy of the depth of what stands still, when something does; and whole when what stands still or the light changed, which for the Sun is whenever the camera moves its framing. What stops counts as still after 8 frames without a change, so what moves only in the Simulation Steps does not stop and start between them on a fast screen. A map is drawn at most once in a frame, however many cameras draw the scene in it; a render from `onFrame` is outside the frame and draws its maps whole. The second map, of what stands still, is made only when first needed and is as large as the one it serves, color included: at Medium, about 32 MiB for the Sun, 12 MiB for a PointLight and 8 MiB for a SpotLight. Nodes, skeletons, morph targets and `onBeforeShadow` make what has them count as moving, as listed in [New in 0.39.0](#new-in-0390-shadow-maps-draw-again-only-what-moved); `material.userData.waicaStillShadow = true` lifts the rule of the nodes alone. With `renderer.shadowMap.transmitted`, a `BundleGroup` or an `LOD` that updates itself, every map is drawn whole, as before.
- **Materials:** preserve Three's opaque/alphaTest behavior. Unlit materials do not visibly receive lighting/shadows merely because their flag is true. No physical transparent shadow transmission or material conversion.
- **Three compatibility:** fixed-frame 3D stepping uses a checked, isolated Three NodeFrame boundary (written for 0.186, unchanged since the move to three 0.187.0) to update cached shadows/skeletons on manual renders without advancing native RAF twice. An incompatible clock fails explicitly. Revalidate when upgrading Three.

See [benchmark notes](../bench/README.md). WebGL2 runtime/editor captures are in [`.sdd/evidence/issue-203-3d-shadows/`](https://github.com/chichex/waica/tree/6c57a63a5c55ee0f209b86a7ae760246ee3374e6/.sdd/evidence/issue-203-3d-shadows) (removed from the tree; the link is the last commit that has it). WebGPU pixels/resources are not positively verified on this host. The user withdrew those two acceptance gates (CA-18/21) from issue #203's delivery on 2026-10-17; the external protocol remains optional future verification. Support and strict assertions remain. Blank frames, WebGL2 fallback and the legacy issue-151 exception are not positive evidence.

Automatic `pnpm test:e2e` still requires the legacy scenarios on both backends and the new shadow pixels on WebGL2; pull request CI runs its WebGL2 leg alone (ADR 0054). Run `pnpm test:e2e --webgpu-shadows` to request the unchanged strict runtime/editor shadow pixel suites on WebGPU too. A requested unsupported/blank WebGPU result still fails; no automatic retry or weaker pixel threshold is added.

## State machines

A `StateMachine` owns a character's per-frame logic: its `states` and their `transitions` are prefab data, the state code comes from the role's logic set (`defineRole`, `defineStates`), and `current` names the active state. Each transition is `{ on, to }`; a trigger is one of:

- `input:<action>` — an unconsumed press of the action this Simulation Step; the transition spends it.
- `timer:<seconds>` — the state has been active for at least that long (exact at the fixed step: `timer:0.3` is 18 steps).
- `signal:<name>` — the state code queued `fsm.signal(name)` this step or the last.
- `clip:end` — the Clip Target reports the clip the current state asked for finished (issue #166). It fires on the step after the clip's last frame has been held for its whole duration, and never for a looping clip (`validate_project` warns `clip-end-on-looping-clip`, the directional `<state>-<dir>` clips and the contract's fallbacks included). A state whose clip the target lacks keeps the previous clip playing but never reads its end as its own. Re-entering a state whose one-shot clip already ended replays it.

A role may be registered without state code (`npc` is): the machine runs its states as pure data and logs nothing. That holds for any role registered with `defineRole`, a Project's own included, on purpose: the engine cannot tell code left out from code forgotten, so the `role "x" has no registered state code` error is only for a name that neither `defineRole` nor `defineStates` registered. `validate_project` reports no `no-state-code` for the states of `npc`'s own starter graph (`NPC_ROLE` passed by reference included); a state you add to it without code still gets one.

Entering a state plays the clip of its name (or its `clip` override) through the entity's **Clip Target**: the first sibling component that plays clips — an `AnimatedSprite` in a 2D scene, an `Animator` in a 3D one — found by `isClipTarget` (a `play` function and a `clipNames` member), not by class. The directional contract resolves `<state>-<dir>` against the target's `clipNames` and mirrors only a target that defines `setFlipX`; a mirrored clip on a target without it plays unmirrored and warns once per state. A turn that only mirrors the running clip (west playing east flipped) re-applies the mirror and leaves the clip alone — a finished one-shot keeps its last frame — while a turn onto another clip name plays it. A clip the target lacks warns once and keeps the previous one; a target whose clips are pending (an `Animator` whose glb is loading) is asked anyway and remembers the request.

## Component lifecycle

Waica keeps the lifecycle boundaries distinct:

1. `Entity.add()` mounts a component and calls its `onReady` immediately. This remains component insertion order so setup behavior does not silently move.
2. During each Simulation Step, entities keep their existing entity order. When an entity's turn begins, `Game` snapshots and resolves that entity's component `onUpdate` schedule, then dispatches only that schedule.
3. Physical `onContact` hooks run from `DynamicBody` while it updates. After all entity component updates a 3D scene's physics world steps and `onBodyContact` follows, then Hitbox `onCollide` hooks run, then the `onCollide` hooks of sensors, and last those of solid bodies that go through each other. Their existing component dispatch order is unchanged.
4. `Game.onUpdate` callbacks run after component updates, collisions, and camera work; input end-of-frame handling follows them.
5. `onFrame` hooks run once per drawn frame, after its Simulation Steps and the projection of the entities, and before the draw. `updateAfter` does not order them: they run in entity order and, within an entity, in component order, and the `Game.onFrame` callbacks follow.
6. `Entity.destroy()` calls `onDestroy` in component insertion order.

Only classes whose prototype chain implements `onUpdate` participate in the update schedule. Passive components remain available to their siblings but receive no update position.

Which work goes in each hook:

- **`onUpdate`: everything that changes the simulation.** It runs once per Simulation Step: up to six times in a late frame, and not at all in a frame with no step due.
- **`onFrame`: work that only feeds the picture**, such as rain, wind or smoke. It runs once per drawn frame, also with zero steps and while the game is paused (`game.simulate = false`). It receives nothing: read `game.time.now`, which stands still during the pause, and `game.stepFraction` in a game that [draws between two steps](#drawing-between-two-steps). In the editor, a component's `onFrame` runs in Play and not in edit mode.

`onFrame` reads the simulation and never changes it: a change made there would depend on the frame rate (ADR 0014), and nothing checks it at run time. Move render objects of your own, such as a mesh added to `entity.node`, not `entity.position`.

## Drawing between two steps

The simulation runs at 60 steps per second. By default each frame draws the last step, so on a 144 Hz display a moving entity stands still for one or two frames and then jumps. With `interpolate: true` a scene, 2D or 3D, is drawn between its last two steps instead:

```ts
const game = new Game({ canvas, interpolate: true })
```

- **What it moves.** The position of the entities, of the engine's particles and of the camera and, in a 3D scene, the rotation of the entities and of the camera, the short way. What is drawn with an entity follows it: its children, its lights and their shadows, its Anchored Pieces and its place in the y-sort. The rotation in a 2D scene, scale, zoom, morph targets and the CSS animations inside an Anchored Piece still change once per step.
- **The skeleton of a `Model` with an `Animator` goes between its last two poses** in a 3D scene (ADR 0074), the bones that the game moves in `onUpdate` included, and so does every node under the clone of the `Model`, whenever it was added; what hangs from a bone is drawn in the drawn hand. A clip that enters with no fade, a finished one-shot that starts over, a rebuilt `Model` and an entity that teleports show the new pose at once. A character that is hidden or out of the camera's view keeps the pose of the last step, and costs next to nothing.
- **Only the picture changes.** `entity.position`, `entity.node.rotation`, the bones of a `Model`, `game.query`, the Pointer, saves and `inspect_runtime` always read the last step, in `onFrame` too.
- **It draws up to one step behind:** 17 ms, or 17 ms divided by the [time scale](#time-scale-slow-motion-and-double-speed), so 67 ms at 0.25. While the game is paused it holds the frame it paused on. The editor's edit mode and a Run Session draw the last step exactly.
- **What moves outside a step** (in `onFrame`, or while the game is paused) is drawn where it was put, as long as it stood still in the last step. This does not hold for a bone that an `Animator` also moves: give its turn to `setBoneTurn` ([Turn a bone over the clip](#new-in-0400-turn-a-bone-over-the-clip)), or turn it in the `onUpdate` of a component with `updateAfter: ['Animator']`.

An entity that goes to another place at once says so, right next to the write that moves it. The call moves nothing, and it covers the entity's rotation, what hangs from it and the camera that follows it:

```ts
hero.position.set(40, 2, 0)
hero.markTeleport()
```

Do not leave the call for later in the step: the camera follows after the component updates, so a call from `game.onUpdate` for a move made in a component cuts the entity and still sweeps the camera.

The engine does it for a scene load, a spawn, a `Respawnable` and a restored Save. A game that moves the camera itself, in a scene whose camera has no `follow`, calls `game.placeSceneCamera()` after the move to cut to the new place. With a `follow`, that call puts the camera on the entity it follows instead. `game.setSceneCamera()` always cuts.

An object you add to `entity.node` already follows the entity. One you add to `game.scene` follows it by keeping the entity's last two positions and drawing at `game.stepFraction`, which is 1 wherever the last step is drawn exactly:

```ts
import { Component, THREE } from '@waica/engine'

export class Halo extends Component {
  static override componentName = 'Halo'
  // The component that moves the body, here a role's StateMachine: this one reads where it leaves it.
  static override updateAfter: readonly string[] = ['StateMachine']

  private readonly from = new THREE.Vector3()
  private readonly to = new THREE.Vector3()
  private readonly mesh = new THREE.Mesh(new THREE.CircleGeometry(0.5), new THREE.MeshBasicMaterial())

  override onReady(): void {
    this.from.copy(this.entity.position)
    this.to.copy(this.entity.position)
    this.game.scene.add(this.mesh)
  }

  override onUpdate(): void {
    this.from.copy(this.to)
    this.to.copy(this.entity.position)
  }

  override onFrame(): void {
    this.mesh.position.lerpVectors(this.from, this.to, this.game.stepFraction)
  }

  override onDestroy(): void {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
```

`updateAfter` has to name the component that moves the body. If it does not, the names of the two decide which runs first (see [Declaring update constraints](#declaring-update-constraints)), and the object can stay a step behind. What moves the body outside its own components, such as a parent or a platform that carries it, can also come later: add the object to `entity.node` then.

Keep the two positions in a component's `onUpdate`, not in `game.onUpdate`: that one also runs on paused frames, where it would lose the earlier position and move the object. After a teleport, copy the new position to both. In an isometric scene, project the result with `projectIsometric`. In a 3D scene, keep the last two `entity.node.quaternion` too if the object turns, and draw it with `slerpQuaternions`.

## Declaring update constraints

An updateable component can declare the sibling writes it must observe with inherited static `updateAfter` metadata:

```ts
import { Component, StateMachine } from '@waica/engine'

export class DamageFlash extends Component {
  static override componentName = 'DamageFlash'
  static override updateAfter: readonly string[] = ['StateMachine']

  override onUpdate(dt: number): void {
    const state = this.entity.get(StateMachine)?.current
    // This update observes StateMachine's state for the same frame.
    void state
    void dt
  }
}
```

The relation is conditional on co-presence. `DamageFlash` does not require a `StateMachine`; when that target is registered but absent from this entity, no edge and no issue are created. A subclass inherits `updateAfter` when it declares nothing and replaces the inherited list when it declares its own list.

Constraints always win over the tie-break. Whenever several components are ready simultaneously, Waica compares their case-sensitive `componentName` values in ascending Unicode code-unit order. It never uses locale collation, prefab order, scene order, or editor card grouping. Repeated names in one `updateAfter` list describe one edge.

## Invalid schedules fail closed

Component identity must be unique within an entity, and both sides of a present constraint must implement `onUpdate`. Waica rejects duplicate component names, unknown targets, passive declarers or present passive targets, self-edges, and multi-component cycles.

At runtime an invalid entity runs no partial update schedule and does not fall back to authored order. Other entities continue updating. The engine logs one diagnostic containing the entity and causes, then logs again only if that entity's composition changes.

Tools can inspect a composition without constructing components:

```ts
import { resolveComponentUpdateSchedule, type ComponentClass } from '@waica/engine'

const registry: Record<string, ComponentClass> = { DamageFlash, StateMachine }
const result = resolveComponentUpdateSchedule(
  ['DamageFlash', 'StateMachine'],
  registry,
)

if (result.ok) {
  console.log(result.order) // ['StateMachine', 'DamageFlash']
} else {
  console.error(result.issues)
}
```

The resolver is pure. Pass the effective component-name list and the complete class registry, including project-owned classes. A valid result contains `order` and no issues; an invalid result contains typed, actionable issues and no executable order.

## Runtime inspection

The engine owns Runtime Bridge protocol 1, but it is dormant during ordinary execution: there is no string-named global, network endpoint or per-frame bridge work. An MCP-owned browser context can install the symbol-keyed ephemeral activation hook before navigation. In that context `Game.start()` registers the fully constructed Game at a paused frame-zero baseline; `Game.dispose()` or page unload unregisters it.

Runtime Snapshots automatically inspect public own component fields and setter-backed accessors while excluding `_` fields, `entity`, `game` and functions. A component can replace automatic discovery with the optional public contract:

```ts
class PathFinder extends Component {
  inspectState(): unknown {
    return { target: this.target, remaining: this.path.length }
  }
}
```

The return value still passes through the bounded safe projector; it is not serialized with arbitrary `toJSON()`. The package root exports the Runtime Snapshot, projection marker, metadata, control and activation types plus `RUNTIME_BRIDGE_PROTOCOL_VERSION` and `RUNTIME_PROJECTION_LIMITS`.

## game.input: Actions from keys, gamepads, the mouse and touch

Every `Game` owns an `input: Input`. Code reads named Actions from it, never keys, pad controls, mouse buttons or touch controls (ADR 0023, ADR 0045). Only the mouse's movement and wheel come raw. `GameOptions.bindings` maps each Action to its source codes, such as `jump: ['Space', 'Gamepad:A']`; a project passes the `bindings` of its `src/controls.json`. `DEFAULT_BINDINGS` is empty, so an Action that no binding names reads 0.

```ts
game.input.held('run')            // some source at 0.5 or above
game.input.justPressed('jump')    // pressed this Simulation Step
game.input.value('right')         // 0..1, the largest of its sources
game.input.axis('left', 'right')  // value('right') − value('left')
game.input.releaseAll()           // let go of every device, as a menu opens
```

- **Sources.** Keys by `KeyboardEvent.code` (`KeyW`, `Space`, `ShiftLeft`). Player 1's pad as `Gamepad:` codes: the first connected pad with the W3C `standard` mapping, kept until it disconnects; any other pad is ignored. Its buttons are `A`, `B`, `X`, `Y`, `LB`, `RB`, `LT`, `RT`, `Back`, `Start`, `LeftStick`, `RightStick`, `DPadUp`, `DPadDown`, `DPadLeft`, `DPadRight` and `Home`; its stick halves are `LeftStickLeft`, `LeftStickRight`, `LeftStickUp`, `LeftStickDown` and the four `RightStick…` ones. `Mouse:Left` and `Mouse:Right` are pressed on the canvas; touch and pen never press them. The on-screen [touch controls](#touch-controls) as `Touch:` codes: the stick halves `StickLeft`, `StickRight`, `StickUp` and `StickDown`, the buttons `A`, `B`, `X` and `Y` (`TOUCH_CODES`), and any name a project's own piece gives a button (`Touch:Order`). An unknown `Gamepad:` or `Mouse:` code warns once and never matches, and so does a `Touch:` name of your own that no button of the piece has.
- **Values.** A key that is down is 1, a pad button its analog value, a stick half its component after a radial dead zone (`GameOptions.gamepadDeadZone`, default 0.2): a shorter stick reads centred, a longer one is rescaled to `(m − d) / (1 − d)`. A touch button is pressed as a key is; a touch stick half is the thumb's travel over the stick's radius, clamped to 1, through the same dead zone at 0.2. An Action's value is the largest of its sources, and it is held at `ACTION_HELD_THRESHOLD` (0.5) or above, so letting go of one device never releases what another still holds.
- **Step-exact.** The pad and the mouse are read once per Simulation Step, before `game.time` and the component updates, and the step's presses end with it. The pad is also read in a frame that runs no step, so a tap on any device that starts and ends between two steps is the next step's press (on a pad, one that lasts long enough for a frame to read it). An Action held as a step closed, then let go and pressed again before the next one, is not a new press. `consume(action)` marks the step's press as spent for whoever checks `consumed(action)`; a `StateMachine`'s `input:<action>` transition does both. `mouseMovement()` is the step's movement while the pointer is locked to the canvas and `wheelDelta()` the step's wheel over the canvas (the Orbit Camera reads both). `requestPointerLock()` and `pointerLocked` reach the Pointer Lock API.
- **Injection.** `injectAction(action, 'press' | 'hold' | 'release', value?)` adds a source by name and returns `false` for an Action no binding names. Only `hold` takes a value, in (0, 1] (default 1); below 0.5 it moves the Action without holding it. A value outside that range, or any value on `press` or `release`, throws a `RangeError` before anything changes. The Runtime Bridge's `press`, `hold` and `release` go through it, and every control result reports `heldActions` and their `actionValues`.
- **Letting go.** `releaseAll()` lets go of every key, mouse button, pad control and touch control and centres the on-screen stick, as the page does when it loses focus. Call it when the game opens its own menu or covers the screen, so the character does not keep walking under it. A key, a button or a finger still down counts again once it is pressed anew. Two things it leaves: an Action held with `injectAction(action, 'hold')` stays held until the game releases it, and a pad stick still tilted below 0.5 is read again on the next frame, so it can move a character slowly under a menu that does not pause the game.

### Touch controls

On a phone or a tablet a game shows an on-screen stick and buttons (ADR 0045). They are the UI Piece `touch-controls` over the game view, and each control is one more source of the Actions that bind its `Touch:` code, so behaviors, motors and state machines need nothing new.

```ts
new Game({ canvas, bindings: { right: ['ArrowRight', 'Touch:StickRight'], jump: ['Space', 'Touch:A'] } })
game.ui.touchControls.mode = 'always' // or 'never', or back to 'auto'
game.ui.touchControls.visible         // shown right now (they draw while the game simulates)
```

- **When they show.** `GameOptions.touchControls` (and `game.ui.touchControls.mode`, read on the next frame) is `'auto'` (the default), `'always'` or `'never'`. Before any input, `'auto'` shows them if the primary pointer is coarse (`(pointer: coarse)`). A touch then shows them, and using the mouse, keyboard or gamepad hides them until the next touch. An idle gamepad or input injected by the Runtime Bridge does not switch the device. Nothing shows while no Action binds a `Touch:` code, and, like every piece, they hide while the game does not simulate.
- **The default piece.** A stick in the bottom-left corner and the buttons around the bottom-right one (A in the corner, B to its left, X above it, Y between them), inside the safe area. A control no Action binds is hidden, and each button shows the name of the first Action that binds it (`jump` as "Jump").
- **A piece of your own.** `src/ui/touch-controls.html` replaces the default, even when the first scene loads after the game started: new HTML for the piece mounts it again on the next frame. The engine shows and hides it, so leave it out of a scene's `ui` list. The engine wires it by attribute: `data-touch="stick"` is the stick (its centre and half its width are the stick's centre and travel) with a `data-touch="knob"` inside that follows the thumb by a CSS `transform`, kept inside the stick; every other `data-touch` is a button, `"A"` to `"Y"` or a name of your own, which carries `data-held` while pressed; a `data-touch-label` inside a button gets the Action's name. Give the parts `pointer-events: auto` and `touch-action: none`; the overlay lets every other tap through.
- **Buttons of your own.** A piece has as many buttons as it draws. Name each in the piece, `<button data-touch="Order">`, and bind that name, spelled the same, in `src/controls.json`: `"order": ["KeyO", "Touch:Order"]`. The names `stick`, `knob` and the stick's halves are taken. On the game's first frame, on any device and in any mode, each bound name with no button in the piece warns once in the console, so a typo shows on a desktop too; a stock control the piece leaves out does not warn. A game that starts before it loads its first scene has no piece of its own yet, so there every such name warns, though its button works once the scene brings the piece.
- **Pointers.** Each control follows its own pointer, so a thumb on the stick and others on buttons work at once. A button is held while any pointer that went down on it is down; a tap that starts and ends between two Simulation Steps still counts as a press. The stick lets go when its pointer lifts or is cancelled. Every control lets go when the page loses focus or hides, as keys do, or the game calls `game.input.releaseAll()`, and a finger still down presses again by touching again. In `'always'`, a mouse presses them too.
- **Looking in third person.** While an Orbit Camera plays and touch controls are enabled, a drag on the game view or the free background of a custom pad turns the camera instead of scrolling or picking. A drag starting on a control stays with that control; a second finger can look around while the first moves the stick.
- **Taps on the world.** A tap on the canvas, not on a control, reaches the `Pointer` as a click (ADR 0010), so click-to-move works by touch; a press on a control never does. With touch look enabled, the Pointer waits until the finger lifts to distinguish a tap from a drag.

## game.audio: sounds, channels and positional audio

Every `Game` owns an `audio: AudioSubsystem`, a mixer that reaches WebAudio only through the `AudioBackend` seam (ADR 0013). `GameOptions.audio` replaces the backend in a project's own tests, since happy-dom has no WebAudio.

```ts
game.audio.play('src/art/hit.ogg', { at: orc })   // 'sfx', scene-scoped, follows the orc
const music = game.audio.play('src/art/theme.ogg', { channel: 'music', loop: true, scope: 'session' })
game.audio.setChannelVolume('music', 0.5)
music.stop({ fadeMs: 800 })
```

- **`play(uri, options?)`** resolves `uri` (a `waica:` uri or a project path under `src/art/`) through the registered scene catalog, loads each file once and returns a `SoundHandle` (`stop({ fadeMs? })`, `playing`, `volume`). Options: `channel` (default `'sfx'`), `volume` (the sound's own gain, default 1), `loop`, `scope: 'session'`, `at`, and with it `referenceDistance` and `maxDistance`. `preload(uris)` loads ahead. A file that fails to load warns once and plays nothing.
- **Channels.** `music` and `sfx` always exist; naming another channel creates it at volume 1. `setChannelVolume`, `setChannelMuted`, `channelState(name)` (`{ volume, muted }`), `channels()` and `master` mix them.
- **Scope.** A sound dies with its scene (ADR 0012): `unloadScene()`, and so every scene swap, stops it unless it was played with `{ scope: 'session' }`. `game.dispose()` stops everything.
- **Autoplay unlock.** Nothing plays before the first key press on the page or the first pointer press on the canvas. A one-shot played before it is dropped (its handle reports `playing: false`); a loop is kept and starts at the unlock on the same handle. While the Game does not simulate (the editor's edit mode) the output is suspended without stopping the sounds in flight. A Run Session counts as unlocked and stays silent.
- **Positional audio.** `at: entity` follows the entity every frame and `at: { x, y, z? }` stays put; without `at` a sound is flat. Volume is full within 3 units of the camera and falls linearly to silence at 16, and the pan follows where the source sits on screen. In 3D the distance includes `z` (see [3D scenes](#3d-scenes)). `game.audio.distances`, the options of `play` and `game.audio.listener` [choose how far a sound is heard, and from where](#new-in-0410-choose-how-far-a-sound-is-heard-and-from-where); the curve stays a straight line.

## game.time: simulated timers and tweens

Every `Game` owns a `time: GameTime` service — `after`, `every`, a single-number `tween`, and a `now` reader — advanced only by Simulation Steps (ADR 0014), never by the wall clock:

```ts
const stun = game.time.after(0.3, () => fsm.goto('idle'), { owner: entity })
game.time.every(1, () => game.stats.set('clock', game.time.now), { scope: 'session' })
game.time.tween({
  from: 0, to: 1, seconds: 0.5, easing: 'quadOut',
  onUpdate: (v) => { overlay.opacity = v },
  onComplete: () => game.loadSceneByName('b'),
  owner: entity,
})
stun.remaining // seconds left, counting down
game.time.now  // seconds of Game Time since the Game started
```

- **`after(seconds, callback, options?)`** runs `callback` once, `seconds` of Game Time later (0 or a negative duration: the start of the next step). **`every(seconds, callback, options?)`** runs it every `max(seconds, 1/60)`, first one interval after creation, with no drift. **`tween(options)`** carries `from` to `to` over `seconds`, calling `onUpdate(value)` synchronously on creation and again on every later step, finishing with exactly `to` then `onComplete()`. Easing is `'linear'` (default), `'quadIn'`/`'quadOut'`/`'quadInOut'`, `'cubicIn'`/`'cubicOut'`/`'cubicInOut'`, `'sineInOut'`, or a custom `(t) => number`.
- All three return a `TimerHandle`: `cancel()`, `active`, `elapsed`, `remaining` (seconds of Game Time). `cancel()` — and owner/scene cancellation — leaves a tween's last applied value in place and never calls `onComplete`.
- **Step placement.** At the start of every Simulation Step, before the Component Update Schedule, `game.time` advances `now`, runs every due timer (due time, then creation order), then advances every tween that existed before that step (creation order). Work a callback creates is never run or advanced in that same step.
- **Scope.** A timer or tween is scene-scoped by default: `unloadScene()` and every scene load — including a Game's first — cancel it, running no callback. `{ scope: 'session' }` survives a scene change. `{ owner: entity }` cancels it immediately when that entity is destroyed, whatever its scope; an owner already dead at scheduling time yields an inactive handle. `game.dispose()` cancels everything in both scopes. This is the opposite default from `game.onUpdate`/`game.events` (ADR 0011), which survive a scene change by construction, and the same one `game.audio.play()` uses (ADR 0012) — see ADR 0017 for why timers follow audio's rule rather than the host-subscription one: a timer's callback almost always closes over the scene that scheduled it.
- **No Promises.** Nothing here returns one, and nothing is async — a `.then` continuation is not step-exact (it runs after the whole synchronous frame), which is exactly what `game.time` exists to avoid. Compose delays with `after`, not `await`.

### Time scale: slow motion and double speed

`game.time.scale` is how fast the whole simulation runs against the wall clock: 1 by default, 0.25 for a quarter of the speed, 2 for double. It changes how many Simulation Steps each frame runs and never how long a step is, so the results are the same ones, sooner or later (ADR 0014):

```ts
import type { TimerHandle } from '@waica/engine'

let normalSpeed = 1 // the game's own speed: 2 while its "speed x2" setting is on
let slowdown: TimerHandle | undefined

// A heavy hit: slow motion for one second of real time.
function heavyHit(): void {
  slowdown?.cancel() // a second hit starts its own second, and the first one's timer does not cut it short
  game.time.scale = 0.25
  slowdown = game.time.after(1 * 0.25, () => { game.time.scale = normalSpeed })
}
```

- **Timers count Game Time**, so `after(s)` takes `s / scale` seconds of real time: multiply the real seconds you want by the scale, as above. They still run at the start of a step, and a step takes 17 ms divided by the scale: at 0.05 the next one, and so the shortest timer, can be a third of a second away.
- **What follows it.** Everything that advances by Simulation Steps: components, timers and tweens, physics, Camera Effects, [Anchored Pieces](#gameuiattach-anchored-pieces) with their `seconds` and CSS animations, and a Run Session playing in real time.
- **What does not.** The rest of the HTML UI, and sounds and music, which keep their speed. A Run Session asked for steps runs exactly those: 60 steps are 60 steps. A Save does not keep the scale.
- **Valid values.** A finite number above 0. Anything else logs one `[waica]` warning and the scale stays as it was. 0 is not a pause, because no timer would run to restore the speed: pause with `game.simulate = false`, and use a small value such as 0.05 for a hit freeze.
- **It goes back to 1** when a scene loads, the first one and a restart included, and on `unloadScene()`, so a game whose timer died with its scene is not left slow. A "speed x2" setting sets it again in each scene: on [`'sceneLoaded'`](#gamesaves-save-and-load) for scenes loaded by name, or right after the call for a direct `loadScene()`, which emits nothing.
- **When it applies.** From the next frame on: the steps a frame already had due still run.
- **Above 1 the cap still holds.** A frame runs at most 6 steps and drops the rest, so a 60 Hz display reaches x6 at most and a 30 Hz one x3.
- **Below 1 there are frames with no step**, so movement looks stepped unless the game [draws between two steps](#drawing-between-two-steps) with `interpolate: true`. Looking around with the mouse in a [3D scene](#3d-scenes) advances once per step too: the Orbit Camera turns by all the movement since the last step, about 15 times a second at 0.25. Without the option it turns at once, and with it the turn is spread over the frames of the step. No movement is lost.

## game.cameraEffects: shake, fade and flash

Every `Game` owns a `cameraEffects: CameraEffects` service beside `game.camera`, which stays a plain three camera, `THREE.OrthographicCamera` in a 2D scene and `THREE.PerspectiveCamera` in a 3D one (ADR 0020). Effects advance only inside a Simulation Step, right after the scene camera, so nothing moves while the Game is not simulating, is stopped, or a Run Session is paused; `step { frames: N }` advances them by exactly N steps. The one exception is a scene of [`loadSceneCompiled`](#new-in-0390-compile-a-3d-scene-before-showing-it) waiting to be shown: its steps simulate nothing and still advance the effects, so the fade that covers the change goes on (ADR 0089).

```ts
game.cameraEffects.shake({ intensity: 0.3, seconds: 0.25 })          // world units, decaying to 0
const out = game.cameraEffects.fade({ to: 'black', seconds: 0.4 })   // 'black' | 'white' | '#rrggbb' | 'clear'
game.cameraEffects.flash({ color: 'white', seconds: 0.15 })          // up to 1, back to exactly 0
out.cancel()                                                          // opacity stays where it was
await out.done                                                        // true: completed; false: cancelled or replaced
```

- **Shake.** An offset added to the camera only while drawing (the world render and Anchored Pieces), never to the base center that follow, deadzone and limits compute, so smoothing never feeds on it. Each axis stays within `intensity · (1 − ease(t / seconds))` (`easing` takes `game.time`'s names, `'linear'` by default) and is exactly `{0, 0}` from `seconds` on. Overlapping shakes apply the largest current amplitude. The jitter is deterministic per Simulation Step (no `Math.random`), so a Run Session reproduces it. It is not re-clamped to `limits`: at a map edge up to `intensity` beyond them can show. Under a fixed `resolution` the offset snaps to whole screen pixels; the base center is never snapped. In a [pixel-perfect scene](#pixel-perfect-2d-scenes) the shaken center is drawn from whole Frame Pixels too.
- **Fade.** Carries an HTML layer over the game viewport — inside the letterbox, above the world, UI Pieces and Anchored Pieces — from its current opacity to 1 in the given color, or to 0 with `'clear'`, and then holds. A new `fade` cancels a running one (its `done` resolves `false`) and starts from the current opacity.
- **Flash.** Its own layer above the Fade, shown at opacity 1 and returned to exactly 0 over `seconds`; it never changes the Fade.
- **Scope.** A Fade is session-scoped: it survives `unloadScene()` and every scene load with its color, opacity and any running progress, so it can cover a scene change. A Shake or Flash is scene-scoped: `unloadScene()` ends it, running no callback (its `done` resolves `false`). `game.dispose()` ends everything and removes the layers. This follows the audio and timer scope notes above (ADR 0011, ADR 0017): a transition fade is exactly the case that must cross a scene change.
- **Invalid arguments never throw.** A non-finite or negative `seconds`/`intensity`, an unknown color or an unknown easing logs one `[waica]` warning and returns a handle whose `done` resolves `false`; no effect changes.
- **Scene Transition.** `SceneTransition` takes `fadeSeconds` (default 0: a hard cut) and `fadeColor` (default `'black'`): it fades out over `fadeSeconds`, loads its destination, then clears over `fadeSeconds` in the incoming scene. Simulation and input keep running; the component ignores further triggers during its outgoing fade. The Runtime Bridge `scene` operation stays a hard cut.
- **Runtime Snapshot.** Every snapshot carries `camera: { shake: { x, y }, fade: { color, opacity }, flash: { color, opacity } }` from the last completed step, under the `'camera-effects'` capability.

A Fade to a color that nothing clears leaves the view covered; the engine does not warn.

## game.ui.attach: Anchored Pieces

A UI Piece shown with `game.ui.show(name)` is a screen-space singleton. `game.ui.attach(piece, entity, options?)` instead creates an **Anchored Piece**: a new instance of the piece that follows `entity` across the screen, with its own shadow root and its own values. Every call is a new instance — five orcs can each carry a `health-bar` — and the screen piece of the same name is never mounted, shown or changed by it.

```ts
const hit = game.ui.attach('damage-number', orc, { offset: [0, 1.2], seconds: 0.8, values: { amount: 3 } })
const bar = game.ui.attach('health-bar', orc, { offset: [0, 1.4], values: { current: 7, max: 10 } })
bar.set('current', 6) // {{current}} and --current update live
bar.remove()
```

```html
<style>
  .bar { position: absolute; transform: translate(-50%, -100%); width: calc(1.2 * var(--waica-unit)); height: 4px; background: #0008 }
  .fill { width: calc(var(--current) / var(--max) * 100%); height: 100%; background: #ef476f }
</style>
<div class="bar"><div class="fill"></div></div>
```

- **Options.** `offset: [x, y]` (default `[0, 0]`) is in world units, added to the entity's render point in render space: `[0, 1]` is one unit up on screen, under `projection: 'isometric'` too. `seconds` gives the instance its own lifetime (below). `values` are the instance's own values.
- **Handle.** `set(name, value)`, `remove()`, `alive` and `element` — the piece's content root inside the instance's shadow root, `null` once removed.
- **Placement.** Once per render frame — after the isometric projection and the camera step, before the render, never per Simulation Step — each instance's shadow host is placed as a zero-size box at its anchor point, converted to whole CSS pixels from the top-left corner of the game viewport; the piece's own CSS centres itself around that point (e.g. `transform: translate(-50%, -100%)`). A move therefore shows on the next frame, not before. All instances live in one layer fitted to the game viewport — the whole canvas, the letterboxed rectangle under a fixed `resolution`, or the whole-scale rectangle of a [pixel-perfect](#pixel-perfect-2d-scenes) frame — with `overflow: hidden`, so they never draw over the letterbox bars.
- **Per-instance values.** Inside an instance, `{{name}}` renders the instance's own value when it has one and the Game stat of that name otherwise (booleans as ✓/✕, missing as empty); `set` updates it in place, and a stat change still updates every placeholder with no instance value. Every number value is also published as the custom property `--name` on the instance (`values: { current: 7, max: 10 }` gives `--current: 7` and `--max: 10`), booleans as `1`/`0`; strings are text only. There are no binding expressions: arithmetic belongs in CSS `calc()`.
- **`--waica-unit`.** Every frame, the anchored layer carries `--waica-unit` inline, and every instance inherits it through its shadow host: CSS pixels per world unit, the game viewport's CSS height divided by the current view height. It follows camera zoom and the letterbox scale, so `calc(1.1 * var(--waica-unit))` sizes a piece in world units while everything else keeps its CSS pixel size. Under a perspective camera each instance's host carries its own unit, measured at its anchor's depth: a piece twice as far from the camera is half as wide (issue #181).
- **Draw order.** The anchored layer sits below every screen-space piece. Within it, every frame, the instance lower on screen draws on top, like y-sort; equal heights keep creation order, later on top.
- **Lifetime.** Without `seconds`, an instance is removed before its entity's `destroy()` returns. With `seconds: S`, it is removed exactly when a `game.time.after(S, …)` scheduled at the same moment would fire — it counts Game Time (ADR 0017), so it never runs out while the Game is paused or not simulating, and until then it counts in `game.time.pending`. If its entity is destroyed first, it lingers frozen where the entity was at `destroy()` time (still moving with the camera) until it expires. `unloadScene()`, every scene load that unloads and `game.dispose()` remove every instance: none outlives its scene. `remove()` is immediate; `set` and `remove` on a removed handle are silent no-ops. CSS animations and transitions inside an instance follow Game Time, not the wall clock: every frame each is paused at the Game Time since it started (the attach, for those the piece starts with), so a paused Game freezes a damage number mid-flight — it resumes from there, even after the overlay hid while not simulating — and `step { frames: N }` advances it by N/60 s.
- **Invalid attach never throws.** An undefined piece name logs one `[waica]` warning per name per Game; an entity that is no longer `alive` logs one per call. Both return a handle with `alive: false` and `element: null` that mounts nothing. To attach only when the project defines the piece, as `Interactable` does with `npc-bubble` and `interact-prompt`, check `game.ui.has(name)` first.
- **Runtime Snapshot.** Every snapshot carries `ui: { shown, anchored }`: the visible screen pieces by name, and each live instance in creation order as `{ piece, entity, x, y, clipped, values }`, with the pixel coordinates of its last placement; `values` are bounded like component state (a string over 4 KiB becomes a `$waica: 'truncated'` marker), and once every entity is cut the 1 MiB snapshot cap drops instances from the end.

The trade-off is ADR 0018's: Anchored Pieces are HTML drawn over the game view, not text rendered in the three scene. They always draw above the world — a label behind a tree draws over it — hide with the rest of the UI overlay while the Game is not simulating (including the editor's edit mode), and do not align to a pixel-art grid.

## game.assets: textures, preload and Assets Ready

Every `Game` owns an `assets: AssetLoader` — the engine's texture cache. `Sprite`, `AnimatedSprite`, `Tilemap`, `ParticleEmitter` and `ParticleEmitter3D` load through it: one fetch and one base texture per URL, kept until the game releases it, and one upload per `pixelArt` they show the image with, since they draw the texture of its [Sprite Batch](#sprite-batches); only a batched `Sprite` with `shape: 'circle'` uploads it apart. Eight crates cost one download and one upload, and so does an effect whose image a sprite already shows. `game.assets.texture(url)` hands out a clone of your own instead, to filter, repeat, offset and dispose: it shares the decoded image but not its upload, because three keeps one GPU texture per `Texture` object. A scene load never waits for images — `loadScene` stays synchronous — and **Assets Ready** is a promise beside it (ADR 0019):

```ts
game.registerSceneCatalog({ scenes, registry })
game.loadSceneByName('main')
await game.assets.ready() // every texture requested so far has loaded, or failed and been recorded
game.start()

await game.assets.preload(['waica:iso-crate', 'src/art/tree.png']) // ahead of a later scene
await game.assets.prepare(['src/art/ogre.png'], { pixelArt: true }) // and ready to draw with no hitch
game.assets.release(['src/art/ogre.png']) // free it once nothing uses it
game.assets.status // { pending, loaded, failed } — a fresh object on every read
```

- **Project art.** A Project's `main.ts` maps `src/art/` paths to built URLs with `import.meta.glob('./art/**/*', { query: '?url' })`, subfolders included (ADR 0049). Tooling asks `globsArtSubfolders(mainSource)` and `isBundledArtPath(path, subfolders)` which files that reaches, and `withArtSubfolders(mainSource)` rewrites an older one-level glob.
- **Cache rule.** Keyed by the URL as received: components pass what `resolveProps` resolved, `preload` resolves each uri through the registered scene catalog first (identity before `registerSceneCatalog`, and for a uri the resolver leaves unchanged). N requests of one URL call the backend once, until `release` forgets it; `status.loaded` counts loads, not requests. Nothing leaves the cache on its own, with one exception below: `unloadScene()`, `loadScene` and `loadSceneByName` never dispose, evict or reset an entry — `main → cave → main` re-downloads nothing. Only `release(uris)` drops the images the game names, and `game.dispose()` disposes every cached base, exactly once, leaving `status` at zeros. The base is never drawn: what is on the GPU is the texture the components share, and "Shared art" and "A scene that replaces another" in [Sprite Batches](#sprite-batches) say when that one is freed: a scene loaded over another uploads only the images the old one did not show.
- **The exception: a scene's environment image and its sky's.** The image of an [Environment Light](#3d-scenes) and those of a [sky](#3d-scenes) are released with their scene, as `release()` would, also when `preload()` asked for them first, so asking for one again loads it again. One that both show is released when neither does. `unloadScene()` releases them at once, a sky that changes live once it lets go of them, and a scene that replaces another once it has its entities, unless it declares the same images. An image something else still shows stays, with `release()`'s warning.
- **`ready()`.** Resolves the first time `pending` is 0 after the call: at once when nothing is pending, otherwise once every URL requested before or while waiting has settled or was released. Readiness is relative to the moment it is awaited — a later spawn that requests new art reopens it until that art settles — and concurrent callers all resolve. It never rejects, and it has no timeout: a stalled image with no error event holds a host that awaits it (a Run Session is bounded by the MCP's session timeout instead).
- **`preload(uris)`.** Requests every uri and resolves once all of them settled, failures included. A component that later asks for the same resolved URL is a cache hit. It only downloads and decodes: the upload to the GPU and the shader are left to the first frame that draws the image.
- **`prepare(uris, { pixelArt })`.** Loads each image as `preload` does, then uploads it and compiles the sprite shader, for the canvas, the Post Effects and the pixel-perfect frame alike. The frame a sprite first shows that image in then uploads no texture and compiles no shader, which is what makes a new enemy with a large sheet arrive without a hitch.
  - The cost is paid when you call it, a large sheet's upload in one go: call it behind a loading screen, in a 2D scene or before loading one. Under a loaded 3D scene the shader may be built for that scene's lights and be compiled again in the 2D one.
  - `pixelArt` must match what draws the image, or it is uploaded again with the other filtering: `true` is the default of `AnimatedSprite` and of a `Tilemap` (pass the map's own value for a sheet of [Tall Tiles](#tall-tiles-2d)), `false` the default of `Sprite` and of `ParticleEmitter`. A `ParticleEmitter3D` has no such option: it always uses `pixelArt: false`.
  - The upload serves everything that shows the image with that `pixelArt`, so a prepared effect uploads nothing on any hit. The shader serves only what draws through a Sprite Batch as a rectangle: `Sprite`, `AnimatedSprite` and Tall Tiles. A Tilemap's floor, a `ParticleEmitter`, a `ParticleEmitter3D` and every sprite of a scene with `render.batch: false` may still compile on their first frame.
  - Two things still upload the image apart: a batched `Sprite` with `shape: 'circle'`, and a clone from `game.assets.texture()`.
  - It waits for the renderer by itself. A prepared image stays ready across scenes until it is released. One that fails to load follows the failure rule below, and a model is ignored with a warning. Unlike `preload`, it can reject: if the upload or the compile fails.
- **`release(uris)`.** Frees each image nothing uses, its GPU memory included, and forgets it: asked for again, it loads again, as if it were new. An image still in use — by a live sprite, tilemap or emitter, by the particles a destroyed emitter left draining, or by a `prepare()` already uploading or compiling it — stays as it is and the console warns. Nothing is left pending: call `release` again once nothing uses it. An image still loading is dropped without a warning, and a `prepare()` waiting for it ends without preparing it. Models are never released; naming one warns.
- **`status`.** `pending` is current; `loaded` and `failed` are cumulative for the Game and only grow until `dispose()`: releasing an image takes nothing away, and loading it again counts it again. A host that wants a loading bar reads it from `game.onUpdate`. That does not run while a [`loadSceneCompiled`](#new-in-0390-compile-a-3d-scene-before-showing-it) scene waits, so a bar read there does not move during the wait: read it from a timer of the page's own for that.
- **Failure rule.** A texture that fails to load is recorded, not thrown: `console.warn('[waica] assets: failed to load "<url>"', error)` once per load, `failed` counts it, `ready()` resolves, and every consumer falls back to its flat material — `Sprite` and `Tilemap` drop the failed map and render their `color` again, a `ParticleEmitter` or a `ParticleEmitter3D` draws flat colored quads, and an `AnimatedSprite` shows the failed sheet's frames as a plain white quad. Asking for that URL again on the same Game is a cached failure — no retry, no second warning — until `release` forgets it.
- **Models.** `game.assets.model(uri)` is the glTF half of the same cache (see [3D scenes](#3d-scenes)): one load per URL, `status` and `ready()` count it, `preload` routes `.glb` and `.gltf` to it. `game.assets.clips(uri)` returns a `ClipsHandle` over the same load, `animations` and `settled` with no clone of the scene: what an `Animator` asks for each of its `animationFiles`.
- **`GameOptions.textures`.** Replaces the real `THREE.TextureLoader` backend for that Game (ADR 0013's seam, applied to textures): `happy-dom` decodes no images, so a project's own tests inject a backend that resolves at once. The Runtime Bridge reports `assets` in its metadata under the `'assets'` capability, and a Run Session waits for `pending === 0` at readiness, after a `scene` operation and before every screenshot.

## The host platform: quit, fullscreen and achievements

Every `Game` talks to the host it runs in through a replaceable platform seam (ADR 0032): the browser, or the desktop shell that `waica export desktop` packages the game into. A game asks the same questions on both and gets an honest answer:

```ts
if (game.canQuit) menu.add('Quit', () => game.quit())
await game.setFullscreen(!game.isFullscreen())
game.achievements.unlock('first-kill')
game.achievements.setStat('kills', 3)
const kills = await game.achievements.getStat('kills') // number | undefined
```

- **`game.canQuit` and `game.quit()`.** `canQuit` is `true` in the desktop shell, where `quit()` closes the app, and `false` on the web, where a page cannot close itself: there `quit()` does nothing (the loop keeps running and nothing throws), so a game hides its Quit button instead.
- **`game.setFullscreen(on)` and `game.isFullscreen()`.** On the web, the browser's Fullscreen API: `setFullscreen(true)` requests it for the page and `setFullscreen(false)` leaves it; `isFullscreen()` is `document.fullscreenElement !== null`. A browser refuses a request made without a user gesture: the promise still resolves, never rejects, and `isFullscreen()` stays `false`, so call it from a key or click handler. In the desktop shell both go to the window, and F11 and Alt+Enter toggle it too. There `isFullscreen()` is a synchronous round trip to the main process that blocks the page until it answers, so read it when a key is pressed or a menu opens, not in every `update`.
- **`game.achievements`.** Store-agnostic: `unlock(id)`, `setStat(id, value)`, `getStat(id): Promise<number | undefined>` and `available`. On the web, and in a desktop build exported without Steam, `available` is `false`, `unlock` and `setStat` do nothing and `getStat` resolves `undefined`. In a desktop build with Steam (`game.json`'s `desktop.steam`) and a running Steam client, `available` is `true` and each call reaches Steamworks; declare every id in `desktop.steam.achievements` or `desktop.steam.stats`.
- **`GameOptions.platform`.** Absent, the Game picks the desktop backend when `window.waicaDesktop` (the shell's preload bridge, `DesktopBridge`) exists, and `WebPlatformBackend` otherwise. A `window.waicaDesktop` of another shape (an engine and a shell whose versions disagree) falls back to the web backend with a console warning that names what it lacks. A project's own tests pass a fake `PlatformBackend` to observe every call. `new WebPlatformBackend(() => element)` fullscreens that element instead of the whole page: the editor's Play passes its Viewport's surface.

## game.saves: save and load

A game keeps its progress after the tab or the desktop app closes through `game.saves` (ADR 0037). A **Save** holds the live scene's name, every stat, `game.saves.data` and the state of each component that keeps some; a **Save Slot** holds one Save.

```ts
const game = new Game({ canvas, saves: { namespace: 'hero-quest', version: 1 } })
game.registerSceneCatalog({ scenes, registry })
// Continue from the autosave, or start on "main" without one.
if (!(await game.saves.load())) game.loadSceneByName('main')

game.saves.data.openedDoors = ['north'] // progress a stat cannot hold, as JSON
game.saves.autosave() // the `auto` slot, without waiting
const saved = await game.saves.save('slot-1') // true when the write succeeded
const slots = await game.saves.slots() // ['auto', 'slot-1']
const save = await game.saves.read('slot-1') // the Save, migrated, without applying it: for a load menu
await game.saves.delete('slot-1')
await game.saves.delete('auto') // start over: the next boot begins on "main"
```

- **What is saved.** The scene (by its catalog name), every stat, `data`, and the components that implement `saveState(): SaveValue | undefined` and `restoreState(state: SaveValue)`. Entity transforms, physics, timers, audio and the camera are not: a Save keeps progress, not a snapshot of the world. An entity destroyed since its scene loaded comes back on load unless the game records it in `data`, as a `Collectible` that stays collected does (below). A saved entity is named by `path`, its names from the scene root (a child's ancestors' names, then its own, ADR 0050), so of entities with the same path, capture and load both take the first whose components can keep state (a warning says so when a later one held some).
- **What a load does.** It puts the progress in first: the stats back to their declared values, then the saved ones, and `data` replaced. Then it loads the Save's scene fresh, as `loadSceneByName` does (during a Simulation Step the swap waits for the next frame), so each component's `onReady` sees the Save's progress, as when a scene is entered during play, and what an `onReady` writes wins (a `Health` publishing its full health to its stat). Last, once every entity of the scene is ready, it calls each saved component's `restoreState` and frames a following camera on its target again, 2D or orbit, since a restored `Checkpoint` may have moved the player. A Save whose scene does not load (the game no longer has it, or another swap already won this frame) puts the previous progress back and answers `false`, and so does a throw while putting it back (a stat listener's, the scene's), though a scene that threw while loading may have replaced the live one. A Save taken with no scene loaded by name (`loadScene(json)`, the editor's Play) has no scene: it goes onto the live scene, named or not, and with none live (a boot) `load()` refuses it with a warning, since nothing would be on screen.
- **`'sceneLoaded'`.** Once a scene loaded by name is ready, deferred or not, `game.events` emits `'sceneLoaded'` with its name. A load waits for it to restore components, and so can anything that needs a whole scene and its name. With [`game.loadSceneCompiled()`](#new-in-0390-compile-a-3d-scene-before-showing-it) it is emitted as the scene loads, before it shows.
- **Components.** `Checkpoint` keeps whether it is the active one; restoring it makes it active and respawns the player there. With `autosave: true` (the inspector's *Save on touch*) touching it also calls `game.saves.autosave()`. `Collectible` with `remember: true` (*Stays collected*) records its name under its scene's name in `game.saves.data.collected` (`{ "main": ["Coin-1"] }`) when collected and, once its scene loaded, goes again if that record names it: neither a load nor entering the scene again brings it back. Its `autosave: true` (*Save on collect*) also autosaves, and remembers as well, since a Save that brought it back would count it twice. Only a pickup its scene loaded with is recorded (a spawned one, loot, never comes back anyway), so give such pickups names unique in their scene. `SceneTransition` with `autosave: true` (*Save on arrival*) autosaves once its destination loaded, so a load starts in that room. A project component opts in the same way:

  ```ts
  class Lever extends Component {
    static override componentName = 'Lever'
    pulled = false
    override saveState(): SaveValue | undefined {
      return this.pulled ? { pulled: true } : undefined
    }
    override restoreState(state: SaveValue): void {
      this.pulled = typeof state === 'object' && state !== null && !Array.isArray(state) && state['pulled'] === true
    }
  }
  ```

- **Slots.** 1 to 64 lowercase letters, digits, `-` and `_`, never a device name Windows reserves (`con`, `prn`, `aux`, `nul`, `com0`–`com9`, `lpt0`–`lpt9`), which no file can have there (`isSaveSlot`). `AUTOSAVE_SLOT` (`'auto'`) is what `autosave()` writes and `save()`, `load()` and `read()` use without a slot.
- **Versions.** `saves.version` (default 1) is written into every Save. Bump it when an update changes what a Save holds, and add `saves.migrations[n]`, which takes a version-n Save to n + 1: `migrations: { 1: (save) => ({ ...save, data: { ...save.data, keys: [] } }) }`. A load runs every step from the Save's version, in order; a missing step leaves it as it was. A Save from a newer version of the game, or from a newer engine (`waicaSave` above `SAVE_FORMAT`), is refused with a warning.
- **Failures.** No method rejects. A failed write, an unreadable slot, a refused Save or a throw while putting one back (a stat listener's, the scene's) is a `[waica] saves:` console warning and a `false` (or `null`) answer. `save()` never writes what a load would refuse: a stat JSON cannot hold (`NaN` and `Infinity` become `null`) makes it warn and answer `false`, and the slot keeps the Save it had. Backend calls run one at a time in call order, so a `load()` right after a `save()` reads it. `capture()` and `apply(save)` are the synchronous halves: the Game as a Save now, and a Save put back; `apply` throws what a stat listener or the scene throws, which `load()` turns into its warning.
- **Where slots live: `GameOptions.saves.backend`.** Absent, the Game picks memory in a Run Session (every page it loads starts with no Save and leaves none behind); the desktop shell's save folder in an exported app, one `<slot>.json` per slot in the app's user-data folder (see [the desktop export guide](../../docs/desktop-export.md)); and `localStorage` on the web, one key per slot under `waica-save:<namespace>:`. Pass a `namespace` (a new Project's `main.ts` passes its name): games on one origin, as every HTML game on itch.io is, share one `localStorage`. The editor's Play passes a fresh `MemorySaveBackend`, so every Play starts with no Save; a project's own tests do the same.

### Matte 3D Models

Setting `matte: true` on a `Model` (including heightmap grounds) draws its meshes with diffuse Lambert lighting, ignoring roughness, metalness, specular maps and environment maps. The Environment Light does not reach a matte `Model` at all, neither its reflections nor its light from every side: under a strong environment and a weak ambient it is darker than its neighbours, so light it with the ambient and the scene's lights. It affects the whole `Model`. Changing it during play redresses the `Model` at once; a heightmap ground reads it when the ground is built, and warns once about a later change. A material given with `setMaterial` that has its own `fragmentNode` or `outputNode` keeps its own output. The occlusion texture, flat shading and draw flags of the file's material are kept.
