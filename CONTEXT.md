# Waica

Archetype-driven web game engine: opinionated rails per game genre on top of a generic TypeScript core.

## Language

**Archetype**:
A genre + camera choice (platformer, top-down, …) packaged as a living declarative npm package (`@waica/archetype-*`) that configures behaviors, physics, camera, controls, animation contract and assets on top of the generic engine. Neither a boilerplate generator nor an engine fork.
_Avoid_: template, genre pack

**Archetype Manifest**:
The standard object every archetype package exports as `ARCHETYPE`: its format version (`waicaArchetype: 1`), id, label, space (2D or 3D), default scenes, registry, palette, prefabs, art, entity icons, bindings, action labels and bundle, plus, when the archetype has them, a directional animation contract and a music bed. Browser entries enrich it with art URLs; Node tooling uses an asset-import-free entry whose registry points at package-relative assets. The engine's `archetypeManifestProblems` names everything a manifest breaks of the format.

**Archetype Package**:
An npm package that exports an Archetype Manifest: one of the four waica ships (`@waica/archetype-*`), or a Third-party Archetype.
_Avoid_: archetype bundle, plugin

**Third-party Archetype**:
An archetype from a package waica does not ship. A Project names it in `src/game.json` as `archetypePackage`, beside the `archetype` id, and declares it in `package.json`; the person installs it with their package manager, and the editor and the MCP read it from the Project's own `node_modules`, never from the network. Its code runs inside the editor and the game, so the editor asks once per Project, package and version whether to trust it. `templates/archetype` is the template to write one from.
_Avoid_: custom archetype, plugin, extension

**Action**:
A semantic input name an archetype declares (`left`, `jump`, `attack`) that behaviors read instead of any device. Every source bound to it — a key, a mouse button, a gamepad button, one half of a stick, an on-screen Touch Control — contributes a value from 0 to 1; the action is held while any of its sources holds it, so letting go of one device never releases what another still holds.
_Avoid_: key, button, control

**Touch Controls**:
The on-screen stick and buttons a game shows on a phone or a tablet, drawn as a UI Piece over the game view. Each is one more source of the Actions that bind it, as a key or a gamepad button is, so nothing that reads Actions knows they exist. They show only when some Action binds one; by default, touch input shows them and using the mouse, keyboard or gamepad hides them. A tap on the canvas is still a click for the Pointer, while a drag in the free area of a playing Orbit Camera turns it.
_Avoid_: virtual gamepad, joystick overlay, mobile controls

**Animation Contract**:
An archetype's declaration of which animation clips a role's states require and how a missing clip resolves through fallbacks. Direction-aware archetypes resolve clips per state × facing, with mirroring as a declarable fallback. The manifest's `animation` is its single source: the runtime, `validate_project` and the editor read the same declaration.
_Avoid_: clip list, animation set

**Direction Gap**:
A facing at which a clip drawn for other facings plays another state's clip or nothing, under a directional Animation Contract; named by the art that fills it (`walk-n`), which also covers the facings mirrored from it. A clip drawn for no facing has no gap: it plays its facing-less clip or degrades to another state's on purpose. `validate_project` reports one as `missing-direction`.
_Avoid_: missing facing, missing direction (for the concept; it is the finding's code)

**Facing**:
The compass direction (`n`, `ne`, `e`, …) an entity reports so its current state resolves to a directional clip. It is read off motion as seen on screen — a motor's screen-relative input or a patrol's projected rail — never off logical axes. In a 3D scene facing is the entity's yaw about +y, turned toward its walk, not a compass clip: no directional clips and no flips.
_Avoid_: orientation, heading, direction

**Clip Target**:
The one sibling component a State Machine plays clips through: it asks for a clip by name on entering a state, reads which names exist and which one runs, and learns from it that a one-shot clip ended (the `clip:end` trigger). An Animated Sprite in a 2D scene, an **Animator** in a 3D one, found by what it can do, not by its class.
_Avoid_: sprite (when the 3D one is meant), animation component, animator (for the 2D one)

**Mirror**:
The left–right turn of a 2D entity: on while its world x scale is negative (the platformer motor's turn, a Child under a Parent whose Mirror is on) or its Clip Target draws flipped (a directional clip's west played from its east), off when both are, since the two cancel. While it is on, the entity draws mirrored, its Children hang in a mirrored frame (in an isometric scene they stand with their logical axes swapped, the screen's mirror there), and its Hitbox, Solid and DynamicBody read their offset and polygon mirrored across its origin the way its art is, along the screen's x axis (in an isometric scene that swaps the logical axes), so a box authored on the side its art faces turns with it. Turning is not moving: a body crosses its origin at once, carrying nothing, except a Child's Solid, which the engine moves like a Moving Platform.
_Avoid_: flip (the Clip Target's own mirror alone), facing (the direction a motor reports), negative scale (one of the two ways in)

**Chassis**:
The factory baseline something starts from and cannot shed: a prefab's core components (appearance, collision — configurable, never removable) and, by extension, the generic project skeleton every new project is created from.
_Avoid_: boilerplate, skeleton

**Project**:
A user's game: a plain-files Vite app (JSON scenes/prefabs/controls/stats, HTML UI, TS roles) depending on published `@waica/*` packages. The unit the editor opens and the MCP operates on.

**Run Session**:
A live, MCP-owned execution of one standalone Project for observation and control. It is keyed by canonical Project path, unique per Project within an MCP server, and never outlives its owning server.
_Avoid_: Dev server, run

**Runtime Bridge**:
The temporary control boundary through which a Run Session observes and controls the single live Game in its Project. It exists only while that Run Session is active.
_Avoid_: Inspection handle, live editor bridge

**Runtime Snapshot**:
A read-only, point-in-time view of a Run Session's game stats and live entities, transforms (world ones, a Child's Parent beside it) and component state. It can be filtered for focused observation without changing the Game.
_Avoid_: State dump, save state

**Project-owned code**:
The TS a user writes inside their project (`src/components`, `src/roles`, `src/states`) extending the archetype baseline. The game executes it, and `validate_project` evaluates it for deep metadata validation; other MCP introspection keeps it distinct from installed package code.

**Role**:
A named behavior definition (`defineRole`) a character references from its prefab JSON — `player`, `patroller`, `chaser`, `npc`, `enemy`, or project-owned ones in `src/roles/`. The third-person archetype registers the 3D `character` role under the name `player`. A Role may be registered without state code (`npc` is, on purpose). Any such Role is a known one, a Project's own included: the engine runs its states as data and logs nothing, so it does not tell code left out on purpose from code forgotten; only a name nobody registered is reported. `validate_project` accepts the states of `npc`'s own starter graph without code.

**Simulation Step**:
The fixed slice of game time — 1/60 s — by which the engine advances every component update, however often the display refreshes. A frame runs as many whole steps as its elapsed time contains, never a fraction of one.
_Avoid_: tick, delta, variable timestep

**Game Time**:
The simulated seconds a Game has advanced since it started: the Simulation Steps it has run, times the step. It stands still while the Game is not simulating and runs continuously across scene changes.
_Avoid_: wall clock, real time, elapsed

**Time Scale**:
How fast **Game Time** runs against the wall clock: 1 is normal speed, below it slow motion, above it fast forward. It changes how many **Simulation Step**s a frame runs, never how long one is, and goes back to 1 with every scene load. A pause is not a Time Scale of 0: the Game stops simulating.
_Avoid_: game speed, time dilation, bullet time

**Timer**:
A callback scheduled on Game Time: it fires only as Simulation Steps advance, never by the wall clock and never while the Game is not simulating. It dies with its scene unless it declares itself session-scoped, and with its owner entity when it names one.
_Avoid_: setTimeout, delay, alarm

**Tween**:
A Timer that carries one number from a start value to an end value over Game Time, reporting the value on every step. Only a Tween that reaches its end value completes; a cancelled one stays wherever it was.
_Avoid_: animation, lerp, transition

**Component Update Schedule**:
The deterministic per-entity sequence in which Waica advances component behavior each frame. It is derived from update constraints and canonical component identity, never from prefab authoring order.

**Update Constraint**:
A component-owned declaration that its per-frame update occurs after named sibling components when they are present. It expresses temporal ordering, not mandatory composition.

**Logical Coordinates**:
The square-grid world in which an isometric scene is authored and simulated; presentation projects it onto the screen while persisted positions remain logical.
_Avoid_: screen coordinates, iso coordinates

**Child**:
An entity that hangs from another, its **Parent**, so it moves, turns and scales with it: a sword in a hand, a lamp on a moving platform, a group of pieces that moves as one. It keeps a **Local Transform**, while its position, rotation and scale stay its world ones, which the engine places after each Simulation Step's component updates, after its physics and before each frame. Destroying a Parent destroys its Children first; detaching a Child keeps it where it is. A scene's Child names its Parent, and a Save keeps its state under its path of names from the root. A 2D Child with a Solid carries its Riders as a Moving Platform does; a 3D Child with a Rigid Body is left to Rapier. A 2D Child of a Parent drawn flipped (its Clip Target's mirror) hangs in a mirrored frame, so it stands, turns and draws mirrored across its Parent, and so do its own Children, with their bodies (their **Mirror** is on). In an isometric scene it stands across its Parent along the screen: its local position's logical axes swap, while its rotation and scale mirror as they do in a flat scene.
_Avoid_: attachment, nested entity, sub-entity

**Local Transform**:
A Child's position, rotation and scale in its Parent's frame, or its Bone's: what its scene entry declares and what the editor writes for it. Writing the Child's world position changes it the same way.
_Avoid_: relative position, offset

**Bone**:
A node of a 3D Model's glTF file, by the name the file gives it, or by a **Bone Path** when the name repeats, that a Child hangs from instead of from its Parent entity: the Child follows the node's position and rotation through every clip, at its Parent's scale, never the file's.
_Avoid_: socket, attach point, slot (a glb may name its node so)

**Bone Path**:
A Bone named by the names of nodes it hangs under, then its own, separated by `/`, for a glb that repeats a name: `Squire/hand.r` is the `hand.r` somewhere under `Squire`. When several nodes answer a path or a name, the Child hangs from the first in the file's tree order.
_Avoid_: bone index, node path (Unity's, whose names are direct children), three's renamed node (`handr_1`)

**Prefab Child**:
A Child a prefab holds, which every instance of it spawns hanging from the instance (or from another Prefab Child, or a Bone): the skeleton's sword in its hand. The prefab lists them flat beside its components, each naming what it hangs from; each holds its own components, keeps the name the prefab gives it, and goes when its instance is destroyed. The scene file holds no entry for one, so the editor selects its instance for it.
_Avoid_: nested prefab (a prefab inside a prefab, which waica does not have), sub-prefab, prefab part

**Child Override**:
An instance's override of a prop of one of its Prefab Children's components, keyed by the child's name (`childOverrides`), beside the overrides of its own components: the Gate skeleton's gilded blade.
_Avoid_: nested override, deep override

**Spatial Query**:
A read-only question about live scene locations or collision geometry, always evaluated in Logical Coordinates. Area and point targeting use Hitboxes, proximity uses entity transforms, and physical rays use Solids; Collision Masks govern automatic dispatch and never narrow a Spatial Query, while visual picking remains separate. A 3D scene asks the same questions of its Colliders (sensors for area and point, solid ones for rays and for a box or sphere swept by `cast`).
_Avoid_: entity scan, render-space picking

**Hitbox**:
An entity's trigger shape in Logical Coordinates, used for overlap, area, and point targeting. It is distinct from the static physical geometry that blocks movement. Its offset and polygon turn with its entity's **Mirror**.
_Avoid_: Solid, sprite bounds

**Collision Layer**:
The single named category a Hitbox belongs to for automatic trigger-overlap dispatch. Its exact lowercase kebab-case name defaults to `default`; invalid names are not targetable and `*` is reserved for masks. In a 3D scene a **Collider**'s layer also decides which solid bodies block each other: two go through each other when the `passesThrough` of either names the other's layer (ADR 0097).
_Avoid_: physics layer, render layer

**Collision Mask**:
The set of Collision Layers a Hitbox declares interest in for automatic trigger-overlap dispatch. Either mask can make a pair eligible and only matching Hitboxes receive callbacks; `*` means every layer, an empty mask means no outgoing interest, and malformed entries do not match. The attacker's mask also names whom its melee blow hurts.
_Avoid_: collision matrix, query filter

**Collision Broadphase**:
The candidate-narrowing stage for collision geometry in Logical Coordinates. It keeps Hitbox and Solid candidates in separate domains and cannot change overlap, query, or ordering semantics. Trigger dispatch and Spatial Queries narrow with a fresh grid each time; 2D movement reads the Solids near it from one index the scene keeps, which is told of every change.
_Avoid_: collision solver, Spatial Query

**Solid**:
Physical geometry in Logical Coordinates that blocks movement and physical rays. A Solid can belong directly to an entity or be derived by a Tilemap. A **One-way Solid** blocks only from above. A Solid stands still unless something moves it; a **Moving Platform** does, carrying its Riders, and so does a Parent moving a Child that has one. Its offset and polygon turn with its entity's **Mirror**, so a ramp placed with a negative x scale rises the way it is drawn; a Tilemap's Solids stay on its grid.
_Avoid_: Hitbox, sprite bounds

**One-way Solid**:
A Solid that stops only what comes down onto it from outside it: a body landing on its top, or a physical ray going down onto a face that looks up. Bodies pass through it moving up or sideways, and a body already inside it falls out. Any shape can be one-way, so a one-way slope is landed on along its top, and a Tilemap's one-way tiles are One-way Solids cell by cell. A platformer player drops through the one-way Solids under its feet by holding down as it jumps.
_Avoid_: platform (any Solid can be stood on), semisolid, pass-through platform

**Walkable Slope**:
A Solid surface no steeper than a platformer motor's max slope, in degrees: the motor walks up and down it at full speed and stays on the ground, standing on it on its Pointed Underside. Steepness is judged over a short fixed run, so it never depends on speed. A steeper surface stops the motor walking into it like a wall, and slides the motor down it when that surface alone holds it up.
_Avoid_: ramp (the demo's prefab is one shape of it), incline, step

**Pointed Underside**:
The shape a platformer motor's hitbox takes while it stands on a Walkable Slope that is not level: its box with the bottom corners cut away up to a point under its center, the sides a little steeper than its max slope. The point rests on the surface, so the motor's feet are on the slope under its center. Everywhere else, on level ground, on a ledge's edge and in the air, the hitbox is the box.
_Avoid_: rounded bottom, capsule, slope foot

**Moving Platform**:
A Solid that travels a path of points, from where it starts through each point and back the way it came or round a loop, at a steady speed, pausing at each point. Moving, it carries its Riders and pushes the bodies it runs into out of its way; a Rider it pushes against another Solid with no room left is squashed, which is lethal damage. A One-way Solid can move too: it carries what stands on it and lifts what it rises into from above, and lets everything else through. In 3D it is a translating Collider instead: it carries characters and dynamic bodies and pushes what it reaches, but waits rather than squeezing a body against another solid.
_Avoid_: mover, elevator (a lift is one path), kinematic platform

**Rider**:
A body that moving Solids carry while it stands on them and push when they run into it: a component that opts in, such as a platformer motor's hitbox. A body already inside a Solid, or dropping through it, is neither carried nor pushed by it.
_Avoid_: passenger, actor

**Ray Hit**:
The first contact between a physical ray and a Solid, recording its Logical Coordinates, traveled distance, outward normal, owning entity, and exact shape. A Tilemap-derived Solid is a point-in-time shape reference, not a durable cell identity.
_Avoid_: entity hit, visual pick

**Tilemap**:
An engine primitive that owns a map as one square lattice of logical cells on a single component, instead of one entity per tile. Under isometric projection those same cells render as diamonds; existing archetypes keep tiles-as-entities until they opt in. Its flat tiles draw as one layer; its Tall Tiles stand up and y-sort. Its grid is the one truth: it ignores its entity's scale and rotation, and so its Mirror, a Parent's included, so what it draws, what collides, what its cell queries answer and what blocks light are the same cells; its entity's position alone places it.
_Avoid_: tile layer, tile grid entities

**Tall Tile**:
A tile of a Tilemap's tileset that stands up out of the map instead of lying flat: a tree, a pillar, a wall. It is declared once per tileset with its height in sheet cells, the painted cell being its base and the cells above it in the sheet stacked on it; wherever it is painted it sorts as one thing anchored at the centre of its cell, in front of what stands behind it and behind what stands in front. It changes only drawing: whether it blocks is still the Tilemap's solid and one-way tiles.
_Avoid_: tall sprite, object tile, upper layer, foreground tile

**Move Order**:
The pointer-issued objective a grid player is currently pursuing: a logical point to reach or a live entity to engage (interact or attack). Each click replaces it; any directional movement input (keyboard or stick, past the dead zone), arrival, or the target vanishing cancels it.
_Avoid_: destination, waypoint

**Navigation Grid**:
The transient lattice of walkable cells that pathfinding plans over, derived from the live scene and never authored. In a 2D scene it is rasterized from the Solids (Tilemap cells included) in Logical Coordinates, a One-way Solid's cells walkable but never entered by a step down from outside it; in a 3D scene it lies on the ground plane, each cell sampled from the fixed Colliders the first time a plan asks about it. With multi-floor navigation enabled for that mover, a cell keeps up to four floors, lowest first, where the slope allows the mover to stand and its body fits above the floor. A walk between floors needs continuous support and clearance, with slopes or steps the mover can climb.
_Avoid_: navmesh, pathfinding map

**Route**:
The way a 3D `Chaser` or `Patrol` walks to its goal over the Navigation Grid: straight at it while the line between them is clear, otherwise from corner to corner of an A* path, or only to the nearest point it can reach. Route searches share a Simulation Step budget when more than two movers follow Routes. A reachable goal is eligible for replanning every quarter second; a failed attempt waits longer unless the goal moves more than a unit, changes floor for a mover with multi-floor navigation enabled, or fixed collision geometry changes.
_Avoid_: path (the cells A* returns), navmesh agent, steering

**Session-scoped**:
What belongs to a running Game rather than to the scene it is currently showing: stats, parameter overrides, input, pointer, renderer, and every subscription its host created. It survives a scene change. Its complement is **scene-scoped** — the entities a scene spawned and the UI pieces it declared or showed as its own — which is exactly what unloading a scene destroys. A Game shows one scene at a time; loading another replaces it.
_Avoid_: global, persistent, permanent

**UI Piece**:
A named, self-contained HTML fragment drawn over the game view that only presents: it shows values through `{{stat}}` bindings and positions itself with its own CSS, while behaviour is wired from code. Shown on the screen once per name, it survives a scene change unless the scene declared or showed it as its own.
_Avoid_: widget, HUD element, panel

**Anchored Piece**:
An instance of a UI Piece that follows an entity across the screen and carries its own values ahead of the Game's stats; one piece can be anchored any number of times, to one entity or to many. It dies with its entity unless it was given a duration, in which case it lingers where the entity last was until that runs out; it never outlives its scene.
_Avoid_: world label, nameplate, entity overlay, world-space text

**Dialogue**:
A conversation on an Interactable: each interact press shows its next line in the speech bubble, and the press after the last line closes it. Hearing the last line ends it (`dialogue:end`); walking away mid-conversation breaks it off, and it starts over.
_Avoid_: cutscene, dialogue tree (it has no choices), quest

**Scene Transition**:
An authored trigger that replaces the live scene with another of the Project's scenes, fired by walking into it or by interacting with it. It names only its destination: the incoming scene places its own player wherever that scene authored it. It may hide the swap behind a Fade that starts in the outgoing scene and clears in the incoming one, and may autosave once the incoming scene loaded, so a load starts there.
_Avoid_: door, portal, warp, level change

**Camera Effect**:
A temporary, screen-level alteration of what the scene camera shows, layered over its follow and limits without changing them: a **Shake** jitters the view and decays, a **Fade** carries the game view to or from a color and holds there, and a **Flash** is a Fade that returns to clear on its own. A Fade is session-scoped so it can cover a scene change; a Shake or Flash dies with its scene.
_Avoid_: screen effect, post-processing, filter, transition

**Pixel-Perfect**:
What a 2D scene that sets `render.pixelPerfect` is: its camera is drawn from whole **Frame Pixels** while the camera it simulates — follow, lookahead, smoothing, limits — stays smooth, and under a fixed resolution its frame is drawn at that resolution and shown at the largest whole scale that fits the canvas, the rest letterboxed. Off by default; the platformer archetype's scenes turn it on.
_Avoid_: pixel snap, retro mode, low-res mode

**Frame Pixel**:
One pixel of what a scene is drawn into: a pixel of the fixed resolution, or of the canvas's drawing buffer without one. A **Pixel-Perfect** scene draws its camera from whole Frame Pixels; matching one art pixel to one Frame Pixel is the camera zoom's job, not the engine's.
_Avoid_: screen pixel (a Frame Pixel spans several on a scaled-up frame), texel, art pixel

**Particle Emitter**:
An entity-owned source of short-lived visual particles, produced continuously or in explicit bursts inside the scene: `ParticleEmitter` in a 2D scene and `ParticleEmitter3D`, whose flat images always face the camera, in a 3D one. It is distinct from `Emitter`, the game's event bus.
_Avoid_: Emitter, Particle System

**Art**:
Any asset file an archetype ships for its demo — sprite sheets, tiles, sounds and glTF models alike — declared as a file, the `waica:*` URI that resolves to it, and which kind of asset it is. One catalog and one emission path into a project's `src/art/`; the kind travels as data, so a picker, a validator or an agent tells a sound from a sprite without parsing file names.
_Avoid_: images, textures, sprites, graphics

**Audio Channel**:
The named mixing group a sound plays on, with its own volume and mute, scaled by a single master. `music` and `sfx` exist from the start; naming any other one while playing creates it. A channel carries mixing and nothing else — how long a sound outlives its scene is declared per sound, not by the channel it sits on.
_Avoid_: bus, track, group, layer

**Assets Ready**:
The state of a Game in which every texture and model requested so far — by a spawned component or by an explicit preload — has loaded, has failed and been recorded or, for an image, was released while it was still loading; a glTF's clips are playable from then on. A host awaits it before its first frame and a Run Session waits for it before reporting ready or capturing a screenshot; a later spawn that requests new art leaves the state until that art settles.
_Avoid_: loaded, preloaded, settled, scene ready

**Sprite Batch**:
A run of sprites that are consecutive in draw order and share a batch key — texture, pixel-art filtering and shape (and, for animated sprites, the sheet) — drawn together in a single call, each sprite one instance carrying its own placement, color and frame. Batching never changes what is drawn in front of what: sprites of another key in between start a new run. Every sprite batches by default; a scene opts out as a whole, falling back to one draw per sprite.
_Avoid_: instanced mesh, sprite pool, atlas

**Render Backend**:
The GPU API a Game draws through: `webgpu` when the browser offers it, otherwise `webgl2`. The browser decides — a game never picks one — and a Game draws nothing until its renderer is ready on one of them; a Run Session reports which one it got.
_Avoid_: renderer, graphics API, driver

**WebGPU Release Gate**:
The checks a release passes on a real GPU before its tag, where WebGPU is checked, because pull request CI runs the browser e2e on WebGL2 alone (ADR 0054): the browser e2e and the benchmark with `--gpu` on the benchmark host, both Render Backends, WebGPU shadow pixels included (ADR 0053). A leg that lands on a software renderer, or whose frames never reach a capture, fails it; it never passes as one.
_Avoid_: GPU CI, smoke test

**Ambient Light**:
The light level a scene has where no light reaches: full light leaves the art as drawn, darker values dim everything that is lit. A scene declares its starting level and a game changes it while the scene runs (a day/night cycle); it dies with its scene. A scene that declares no lighting is drawn exactly as an unlit one.
_Avoid_: darkness, global light, brightness

**Environment Light**:
The light and the reflections a 3D scene's surroundings give its models, from every side: a metal or glossy surface reflects them, sharper or blurrier by its roughness. It comes from an equirectangular image of the Project or, without one, from a neutral indoor environment the engine brings. It adds to the Ambient Light and every other light, casts no shadow and draws no background. A scene declares it, off by default, and a game changes only its intensity while the scene runs; it and its image are freed with their scene.
_Avoid_: environment map, skybox (nothing draws it; the Sky is apart), image-based lighting, reflection probe

**Sky**:
The image a 3D scene shows where nothing is drawn, from one equirectangular image of the Project or from the six of a cube map. It turns with the camera and never moves with it, no Fog covers it, and it lights nothing: the Environment Light is declared apart, even with the same image. It can be turned around the vertical axis and made brighter or darker. The scene's background color shows until its images arrive. A scene declares it, off by default, and a game changes it, puts it or takes it away while the scene runs; it and its images are freed with their scene.
_Avoid_: skybox, skydome, backdrop (a 2D layer), background (the color)

**Fog**:
The color a 3D scene fades into with the distance from the camera: linear, from where it starts to where it is full, or exponential, thicker from the camera on by its density. Without a color of its own it has the scene's background color. Everything the scene draws fades into it but added light, such as a flame's particles, which fades to nothing; interface pieces and the editor's overlays do not. A scene declares it, off by default, and a game changes it, puts it or takes it away while the scene runs; it dies with its scene.
_Avoid_: mist, haze, depth cue, draw distance (nothing stops being drawn)

**Emissive**:
A drawable that ignores Ambient Light and the lights around it and always shows at full brightness — a torch flame, sparks, a glowing sign. Everything else in a lit scene is darkened or brightened by the light that reaches it.
_Avoid_: unlit, glow, fullbright

**Reflection**:
What a flat surface of a 3D scene shows of it, as a mirror or a puddle does, for a material of the game's to read: everything, or only the entities that the game chose and what hangs from them, over the scene's background, lit, shadowed and fogged as in the picture and with no ambient occlusion. A game makes one from code; no scene declares it.
_Avoid_: mirror (the left–right turn of a 2D entity), reflector (three's node), environment map (the Environment Light)

**Space**:
What a scene's `z` axis and camera mean, declared as `render.space`. A `2d` scene (the default) is the orthographic world, where `z` only orders what is drawn; a `3d` scene makes `z` a world axis under a perspective camera, with a depth buffer deciding what is in front and no layer bands, y-sort, isometric projection, Sprite Batches or light-map. A scene is one or the other; 2D and 3D components do not mix in it.
_Avoid_: mode, dimension, 2.5D

**Editor Camera**:
The editor's own perspective camera over a 3D scene being edited: it starts as the scene camera, orbits, pans and zooms without ever writing the scene's camera block, and is remembered per scene. The Game draws, picks and projects through it while it is set (`CameraRig.setViewCamera`); Play draws through the scene camera.
_Avoid_: scene camera (the one Play uses), viewport camera, view (the 2D zoom)

**Prefab Stage**:
The editor's view of one prefab alone, where an edit reaches every instance. It is in its archetype's space: a 3D archetype's prefab stands at the origin of a 3D scene the editor builds and never saves or plays, seen through the Editor Camera, which frames it when it opens, and lit by the stage while the prefab brings no light of its own.
_Avoid_: prefab mode, prefab editor, prefab preview, prefab view

**Model**:
A 3D thing an entity draws in a 3D scene: a glTF/glb file loaded once through `game.assets`, or a primitive shape (box, sphere, plane) with a color and a size. The entity's position, rotation and scale place it, a click can pick it, and an **Animator** beside it plays the file's clips, and those of its **Animation File**s.
_Avoid_: mesh, 3D sprite, object

**Model Copies**:
The many places where one **Model** draws its glb or its shape, thousands of them in one draw call per material: a meadow of the same tuft, a forest of the same pine. Each has a place, a rotation and a scale in the frame of the entity, written as one compact text in the scene file or set as a list by the game. A copy is not an entity: it has no components, name, clips, click or Collider, and whatever needs one is a Model of its own.
_Avoid_: instances (what a **Sprite Batch** and three have, and a prefab's too), clones, foliage, scatter

**Lighter Version**:
A glb of fewer triangles that a **Model** draws in place of its own from some distance to the camera on: the old tree at the end of the forest. It is made beforehand and declared in the scene, and each of the **Model Copies** takes the one for its own distance. The change is a cut. Only the picture and its shadow change: a click, a Collider and the **Animator** know the Model's own file, so a Model with a skeleton, or with an Animator beside it and no copies, has none. Past its draw distance a Model draws none of them, and is still there.
_Avoid_: LOD, level (what a game plays), impostor (a flat image, which this is not), proxy

**Wind**:
What sways a **Model** in a 3D scene, from its base, which stands still, to its top, which goes the farthest: all of it, or only the materials of its glb that the scene names, such as the leaves and not the trunk. It blows the same way over the whole scene, as a wave that reaches the **Model Copies** one after another, and by Game Time, so a pause stops it. Only the picture and its shadow move: a click and a Collider do not.
_Avoid_: sway animation (a clip of the **Animator** is one), breeze, weather

**Animator**:
The component that plays a Model's glTF clips, and those of other files made for its skeleton or for another one through a **Bone Map**: one mixer over the entity's own copy of the file, advanced once per **Simulation Step**, fading between clips from the weight each one has, with per-clip loop and speed overrides, a per-clip fade into each clip, **Root Motion** for the clips that opt in, **Blend**s, virtual clips that mix several by a named parameter, and **Animator Layer**s, which play a clip on part of the body over the rest or add one to the pose below. The game can choose the second that a clip of the base shows, which holds it there until the game gives it back, and turn a bone over what the clips do, around the character's axes. The **Clip Target** of a 3D scene.
_Avoid_: animation controller, animation player, mixer (three's, which it owns)

**Blend**:
A virtual clip of an **Animator** that mixes some of the clips it plays, whichever file they come from, by a named parameter the game sets (the `character` role's planar speed): the two clips around its value weigh linearly, smoothed step by step, and every clip of it keeps one shared phase so the feet land together. A State Machine plays it by name like any clip; it never ends.
_Avoid_: blend tree (one dimension, no nesting), blend space, animation layer

**Animator Layer**:
A named part of a Model's skeleton, some bones with everything under them, on which an **Animator** plays a clip of its own over the base, what the rest of the body is doing: the arms hold a shield up while the legs walk. The game plays and stops it, a State Machine never does; it fades like any clip, and stopped or at the end of a one-shot its bones follow the base again. An additive one takes no bone: it adds how far its clip goes from a reference pose to whatever is below it, on its bones or on the whole body, by a weight the game sets, so a character flinches and keeps running. It takes no part in **Root Motion**. Not a **Collision Layer**, which sorts Hitboxes and Colliders.
_Avoid_: mask, avatar mask, override layer, upper-body animation

**Animation File**:
A glb whose clips an **Animator** plays on its Model besides the Model's own, loaded once however many characters share it. Its bones have the names of the Model's, or a **Bone Map** pairs them.
_Avoid_: animation library, clip pack

**Bone Map**:
Which bone is which between the skeleton an animation file was made for and a **Model**'s: the Model's hips and the pairs of bones whose names differ, written once in the Project's `src/game.json` and named by each **Animator** that plays such a file. Its clips are converted to the Model's skeleton when they load, so the limbs point where the clip means them to whatever the two rest poses and sizes. Nothing is guessed: a bone it does not name matches by its own name.
_Avoid_: retarget profile, avatar, rig mapping, skeleton mapping

**Root Motion**:
A clip moving its entity by the travel its root bone makes on the ground plane, instead of playing in place: opted into per clip on an **Animator**, read step by step from the clip's own keys and weighed like the pose, the root held still over the entity while the entity travels. A kinematic **Rigid Body** travels through the character controller on top of its desired velocity, so walls and slopes stop it like a walk; the root's height and turn stay in the pose.
_Avoid_: animation-driven movement, in-place (the opposite), root bone (the bone it reads)

**Sun**:
The directional light of a 3D scene: it shines along one direction in world space, wherever its entity stands, with a color and an intensity. It casts soft PCF shadows by default. A finite, texel-stable volume follows the active camera, not the entity or world origin; scene quality and nullable per-light overrides control it.
_Avoid_: directional light, sunlight, global light

**Point Light**:
An entity-owned source of light in a 3D scene: it shines in every direction from its entity's position plus a transformed offset, reaching a distance (or without limit) and fading with decay. It casts soft PCF shadows by default, using six cubemap views and a finite Euclidean radius no larger than its positive lighting distance. Shadow reach never truncates illumination. Not the 2D **Light**, which paints a light-map.
_Avoid_: lamp, bulb, Light

**Spot Light**:
An entity-owned cone of light in a 3D scene: it shines from its entity's position plus a transformed offset along a direction in the entity's local frame, inside a half-angle in degrees whose edge softens with a penumbra, reaching a distance (or without limit) and fading with decay. It casts soft PCF shadows by default through one perspective view over the cone, with a finite range measured as depth along its axis, no larger than its positive lighting distance. Shadow reach never truncates illumination. Not the 2D **Light**, which paints a light-map.
_Avoid_: spotlight, flashlight, Light

**Shadow Turn**:
One of the shadows a 3D scene allows at the same time, when it limits them, and which **Point Light** or **Spot Light** has it now. The lights that matter most to what the camera looks at have the turns; the others still light the scene. A turn passes with the Simulation Steps: one shadow fades out, then the next one in. The **Sun** always casts and takes none.
_Avoid_: shadow slot, shadow budget, shadow priority

**Component Space**:
The space a component class belongs to, declared on the class as `static space`: `'2d'` (it draws, collides or lights the orthographic world), `'3d'` (it needs a perspective camera) or `'both'`, which is what a component that says nothing is. `validate_project` reads it to keep each kind out of the other's scenes; project-owned components may declare it too.
_Avoid_: dimension, mode, 2D flag

**Physics World**:
The one Rapier world of the live 3D scene, created when the scene loads and the physics module is ready, stepped once per Simulation Step after every component's `onUpdate`, and freed with the scene. A 2D scene has none. The module arrives asynchronously and counts as a pending asset, so Assets Ready waits for it.
_Avoid_: physics engine, simulation, Rapier scene

**Simulation Block**:
The `simulation` entry of a 3D scene's JSON, holding the physics world's settings; today only `gravity` (default `[0, -9.81, 0]`). A 2D scene may not declare one.
_Avoid_: physics config, world settings

**Collider**:
The collision shape of an entity in a 3D scene: a box, sphere, capsule or cylinder of an explicit size, or the shape of the glb that the **Model** on the same entity draws, as a mesh (its triangles, a surface with no inside, for the level only) or a hull (its convex hull, for something that moves), which it has once that file arrives. Its `shapes` may add extra shapes, each a box, sphere, capsule or cylinder with a place and a turn of its own (never a mesh or a hull, which are only for its own shape): together they are one body, with the same layer, mask, `passesThrough`, friction and restitution. Alone it is a fixed wall or floor; with a **Rigid Body** beside it, the body that moves. With `sensor: true` it is a trigger instead, the 3D counterpart of a **Hitbox**: it detects overlaps through the same Collision Layer and Mask and never pushes or is pushed. With `enabled: false` the entity has no body until the game turns it on again: nothing is stopped by it or finds it, and the entity goes on.
_Avoid_: hitbox (the 2D trigger), solid (the 2D wall), physics shape

**Rigid Body**:
What makes a **Collider** move: `dynamic` falls, bounces and stacks under the scene's gravity and writes its pose to its entity every step; `kinematic` is a character, moved by the engine's character controller from a desired velocity on the ground plane, any **Root Motion** of the step and its own vertical velocity, stopping at walls, climbing steps and standing on the ground. Needs a Collider on the same entity.
_Avoid_: body, DynamicBody (the 2D component), physics object

**Character Motor**:
The behavior that turns the player's actions into a kinematic **Rigid Body**'s walking, running, rolling and jumping — on the world axes (`-z` is forward) or relative to the **Orbit Camera** — and turns the model toward where it walks at a turn speed; it moves nothing itself. Not the 2D motors, which resolve their own collisions against **Solids**.
_Avoid_: character controller (Rapier's, which the engine drives), player movement

**Orbit Camera**:
A 3D scene's perspective camera when its block names an entity to `follow`. The locked mouse, a free touch drag or the orbit Actions turn its yaw and pitch; the wheel changes its distance. Once per Simulation Step it moves in front of any fixed level geometry between it and the entity (characters and moving bodies never push it). A camera-relative mover walks "forward" away from it.
_Avoid_: follow camera (the 2D one), chase camera, third-person camera

**Spawner**:
An entity that spawns a prefab every few seconds while it may: while fewer than its `max` spawns are alive, it has spawns left and, when it has a range, a player is near. Each spawn is named after it and announced as a `spawn` event.
_Avoid_: spawn point (where a Respawnable started), wave, generator

**Spawn Loop**:
Prefabs whose Spawners spawn one another round to the first, or one prefab whose Spawner spawns itself. It would spawn without end, so the runtime cuts it where it comes round: a Spawner never spawns a prefab up the line that spawned it. `validate_project` reports one as `spawner-loop`.
_Avoid_: spawn cycle, recursion, lineage (what the runtime cuts it by)

**Checkpoint**:
A place the player comes back to: when the player overlaps its trigger it becomes the active one, every other turns inactive, and the player's Respawnable respawns there — moved by its spawn offset, in its own frame, so a banner hung on a wall respawns the player on the floor in front of it — from then on, after a death. The active one is kept in a **Save**, and one that autosaves writes the autosave slot when touched.
_Avoid_: save point, spawn point (where a Respawnable started)

**Save**:
The progress a game keeps after the tab or the app closes: the live scene's name, every stat, the game's own data (which pickups stay collected, among others) and the state of each component that keeps some (the active Checkpoint) — never a snapshot of every entity. Loading one puts that progress in place, then rebuilds its scene fresh, so the scene starts as if entered during play, and last gives each component its state back. It carries the game's save version, and an older one is migrated step by step on load.
_Avoid_: save state, snapshot (the Runtime Snapshot is something else), savegame, persistence

**Save Slot**:
A named place that holds one Save — `auto` for the autosave, any other lowercase name for a game's own slots. Where slots live depends on the host: a file per slot in the desktop app's user-data folder, `localStorage` under the game's namespace on the web, memory in a Run Session or the editor's Play.
_Avoid_: save file (on the web it is no file), profile

**Inventory**:
What the player carries: the Game stats its pickups add to (`keys`, `points`) and that a Door or other behavior reads or spends. Session-scoped like every stat, so it survives a scene change; an item is a name with a count, nothing more.
_Avoid_: bag, items, inventory component

**Door**:
An authored barrier that blocks the way — its Solid in 2D, its solid Collider in 3D — until it opens: when the player touches it or interacts with it, holding the keys it asks for, if any. Opening destroys it. A stat it names remembers it is open across scene changes, and setting that stat opens it. Not a Scene Transition: it never changes scene.
_Avoid_: gate (the demo's name for one), lock, barrier

**Interact Scan**:
The lookup a player runs every step for the nearest Interactable within that Interactable's radius: it shows the interact prompt, and an interact press interacts with it, so its sibling components (a Door, a Scene Transition, a Dialogue) answer; a click-to-move order that reaches it interacts the same way. Only the top-down and isometric player roles run it, in 2D scenes; the platformer and third-person players never interact, so what opens on interact there never opens.
_Avoid_: interaction system, use key, talk

**Enemy role**:
The `enemy` role of a 3D melee foe: it patrols (with a Patrol) until the player comes within its Chaser's range, chases, winds up still and facing the player within its MeleeAttack's range, strikes once, flinches in `hurt` when hit and stays down in `die`. It patrols and chases along a Route, around the level's walls and up its steps.
_Avoid_: AI, mob, chaser (the 2D role)

**Shooter**:
What fires shots: a component that spawns a projectile prefab ahead of its entity and launches it — when an Action is pressed (the player's gun), or on its own every few seconds while a player is within range (a turret) — along its facing or at that player.
_Avoid_: gun, weapon, spawner (which spawns things that are not shots)

**Projectile**:
A shot in flight: it flies straight on its own, finding walls by ray along each step, and hurts the first thing it hits that may be hurt — what its Hitbox mask names in 2D, the solid body its shooter's Collider mask names in 3D — then is gone; so is a shot that has flown its range. It never hits its shooter.
_Avoid_: bullet (one kind of it), missile

**Light**:
An entity-owned source of 2D light: a radius in logical world space (an ellipse on an isometric screen), a color, an intensity, a falloff that is smooth or split into bands, and a shadow edge that is hard or soft. Solid tiles stop it, but the face of the tile it reaches is lit. Lights brighten what Ambient Light leaves dark; they never darken.
_Avoid_: lamp, glow (in a 3D scene the counterparts are a **Point Light** and a **Spot Light**)

**Post Effect**:
A screen-wide change to the look of the game frame. Most work over the finished frame — a vignette darkening the edges, a color grade shifting tint, contrast and saturation, an exposure multiplying its light, a gamma brightening its midtones or, in a 3D scene, a high dynamic range whose tone mapping rolls light above white off and a bloom that spreads that light as a soft halo around it. One works before it is finished, also only in a 3D scene: an ambient occlusion, which darkens the **Ambient Light** alone, in corners and where objects touch. Every one is off by default; a scene that uses none draws exactly as one without them. Camera Effects sit above it and are never altered by it.
_Avoid_: filter, shader, post-processing, Camera Effect

**Host Platform**:
What a Game runs inside: the browser, or the desktop shell `waica export desktop` packages it into. The Game reaches it through one replaceable seam (`GameOptions.platform`) to quit, go fullscreen and record achievements, and gets an honest answer on either. On the web `game.canQuit` and `game.achievements.available` are false; in the desktop shell `quit()` closes the app, and achievements are available only in a build exported with Steam while a Steam client runs. The page never touches Node: the shell's main process answers each call over IPC.
_Avoid_: Electron API, Steam API (the seam names neither)

**Web Export**:
A Project's own build with relative URLs, so it runs from whatever folder a host serves it from: `waica export web` writes it as a folder and as a zip with `index.html` at its root, the shape itch.io takes for an HTML game. It is what `npm run build` writes, but for where its URLs point; the editor's Export button builds the command for it.
_Avoid_: HTML export, web build (for `npm run build`'s `dist/`, which keeps root URLs)

**Storage Mode**:
Where the files of the Project open in the editor live, named by the chip in the editor's toolbar: a picked folder (Chrome and Edge reach it through the File System Access API), a Served Folder (the waica CLI reads and writes it, in any browser), or memory (the demo, lost with the tab). An edit saves the same bytes in each; only where they go differs.
_Avoid_: backend (a Render Backend is something else), file system type

**Served Folder**:
The one folder `waica <folder>` reads and writes for the editor, through a file API on its own localhost server that stays inside that folder and answers only the pages that server served. It is how the editor edits a Project's plain files in place on Safari and Firefox, which lack the File System Access API, and it works in every browser; the editor opens its Project as soon as the page loads, or offers to create one in it while it is empty.
_Avoid_: remote project, server mode, workspace
