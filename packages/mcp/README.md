# @waica/mcp

MCP server for developing Waica games with an agent. It operates on a Project's plain files and can own a temporary browser-backed Run Session for deterministic runtime observation and control.

This package is private and is never published on its own. It ships inside `@waica/cli`, together with the built server and fallback `@waica/*` libraries.

## Connect

```bash
claude mcp add waica -- npx -y @waica/cli mcp
```

From this repository, against the built checkout:

```bash
pnpm build
claude mcp add waica -- node /absolute/path/to/waica/packages/cli/dist/cli.js mcp
```

## Prerequisites and trust boundary

All tools require Node 22.18 or newer. Runtime tools additionally require:

- macOS or Linux. `start_project` rejects Windows; the eleven file-oriented tools continue to work there.
- The Project's dependencies already installed and its declared npm, pnpm, Yarn or Bun executable available.
- A compatible system Google Chrome or Chromium installation. The server uses `playwright-core`; it never downloads or bundles a browser.

`start_project` executes the trusted Project's declared `dev` script and loads the Project in a real browser. Trusted Project code runs with the user's normal local permissions; this is **not a sandbox**. The server never runs install, changes a lockfile, accepts an arbitrary command, or exposes a network control endpoint.

## `project_path` model

Every tool takes an absolute `project_path`. An MCP stdio process belongs to the agent host, so its working directory does not identify the Project reliably. Relative paths are rejected.

`create_project` expects a missing target whose parent exists, or an empty directory; with `archetype_package`, a folder holding only that package's install (see [Third-party archetypes](#third-party-archetypes)). File-oriented and runtime tools expect a Waica Project marked by `src/game.json` or `src/scenes/main.scene.json`. Run Sessions canonicalize real paths, so symlink aliases identify the same session. No public session id is exposed.

## Tools

| Tool | Description |
|---|---|
| `create_project` | Create the Project chassis, optionally with the playable archetype demo. |
| `list_components` | List installed component metadata and textual project-owned code paths. |
| `describe_archetype` | Describe the active or requested installed archetype manifest. |
| `project_summary` | Summarize scenes, prefabs, code, UI, stats and controls from plain files. |
| `validate_project` | Return machine-readable findings for every Project file and typed reference. |
| `scaffold_component` | Create the editor-compatible TypeScript starter for a component. |
| `scaffold_prefab` | Create an object, tile or character prefab without overwriting an existing file. |
| `scaffold_role` | Create the editor-compatible TypeScript starter for a custom role. |
| `scaffold_state` | Create state code for a role and state. |
| `scaffold_ui` | Create the editor-compatible HTML starter for a UI piece. |
| `configure_desktop` | Merge settings into `src/game.json`'s `desktop` block and return the resulting block. |
| `start_project` | Start or reuse a browser-backed Run Session and return its paused initial Runtime Snapshot. |
| `stop_project` | Stop a Run Session and prove its browser, process group and loopback port are gone. |
| `inspect_runtime` | Read a filtered Runtime Snapshot without mutating the live Game. |
| `control_runtime` | Press, hold or release a semantic action; click the game canvas; send a mouse look; load another scene; pause, resume or step simulation frames. |
| `capture_screenshot` | Capture the composited Game surface, including Waica HTML UI, as one PNG block. |

Scaffolds never overwrite existing files. `list_components` keeps project-owned TypeScript textual and does not execute it.

## Run Sessions

`start_project` validates the Project, package manager, installed dependencies and browser before starting resources. It invokes only `scripts.dev`, forces a loopback host and an MCP-allocated strict port, probes the emitted URL, installs the ephemeral Runtime Bridge before navigation, and waits for exactly one live `Game` plus an initial snapshot. `headless` defaults to true; `browser_executable_path`, viewport and timeout can be overridden.

A ready Run Session starts **paused** at frame 0 and simulation time 0. The Game surface and visible HTML UI remain rendered, but components, collisions, camera updates, callbacks and input end-of-frame work do not advance until `control_runtime` steps or resumes it.

Readiness is also **Assets Ready** (ADR 0019) when the Runtime Bridge reports the `assets` capability: `start_project` additionally waits until the Game's `assets.pending` is 0 — every texture and glTF model the booted scene requested, and in a 3D scene the physics module, has loaded, or failed and been recorded — polling the bridge's metadata on the readiness cadence within the session timeout, and on timeout fails with the last `assets` numbers in `diagnostics`. `control_runtime` with `operation: 'scene'` waits the same way after the swap and before answering, and `capture_screenshot` waits before capturing — past the timeout it returns a `runtime-operation-failed` error with the numbers rather than a half-textured PNG. No other operation waits, `inspect_runtime` never waits, and waiting never advances `frame`. Every runtime tool result — `start_project`, `control_runtime`, `inspect_runtime` and `capture_screenshot`'s metadata — carries `assets: { pending, loaded, failed }`, cumulative for the Game (`loaded` counts distinct URLs, plus the physics module once, and a scene swap re-downloads nothing). A Project whose `@waica/engine` build predates the capability never waits and its results carry no `assets` field, exactly as before.

- `press` is held for one simulation frame and releases automatically.
- `hold` stays down until `release`; repeated down operations do not create another edge.
- `hold` takes an optional `value` in (0, 1] (ADR 0023): the action is held at that analog value — a half-tilted stick, as far as the Game can tell — and without one it is held at 1, exactly as before. The value is one more source of the action (its value is the max across keys, the pad and injections), and an action counts as held at 0.5 or above, so a `hold` below 0.5 moves it but is not held: it is absent from `heldActions`. Only `hold` accepts `value`: `press`, `release` and every other operation reject it, and a value outside (0, 1] is rejected by input validation. Every `control_runtime` result carries `actionValues` (`{ <action>: value }` for each held action) next to `heldActions`. A Project whose `@waica/engine` build predates the `analog-actions` Runtime Bridge capability gets `runtime-incompatible` for a `hold` with a `value` instead of a hold at 1, and its results carry no `actionValues`.
- `step` advances whole Simulation Steps of 1/60 s each: `frames` (1–600, default 1) says how many. There is no `dt` — the step size is an engine constant, so a request reproduces the same simulation everywhere — and a call that sends one is rejected by input validation naming `frames`. `simulationTime` is `frame × 1/60`, never a running sum.
- `resume` uses RAF-driven real time; `pause` returns to deterministic control without wall-clock catch-up.
- `scene` takes a `scene` name and loads that scene from the Project's registered catalog (`game.registerSceneCatalog`) in place of the live one. It is a hard cut with no fade and does not advance `frame`. An unknown name fails with `runtime-operation-failed` and lists the names in `diagnostics.availableScenes`.
- Only action names installed in the live Game bindings are accepted for `press`/`hold`/`release`. Physical key codes and arbitrary DOM events stay unexposed, but a primary-button click is: `{ operation: 'click', x, y }` (`x`/`y` are logical coordinates in a 2D scene; in a 3D scene they are canvas CSS pixels from its top-left corner, and a point on a letterbox bar, off the canvas or whose ray meets neither a model nor the ground picks nothing) resolves through the engine's own Pointer — the same camera/letterbox/projection conversion and entity picking a real click on the canvas uses — and is queued the same way a press is, taking effect on the next stepped frame. A Project whose `@waica/engine` build predates this (no `click` in the Runtime Bridge's reported capabilities) gets `runtime-incompatible` instead of a silently ignored click. A mouse look is too: `{ operation: 'look', dx, dy }` adds `dx`, `dy` CSS pixels of mouse movement to the next Simulation Step as if the pointer were locked to the canvas, which turns an orbit camera (issue #181); both must be finite numbers, and an engine without the `look` capability answers `runtime-incompatible`.

`inspect_runtime` returns stats plus live entities, stable opaque ids, transforms (world ones; a child's entry adds `parent`, its parent's id, ADR 0050) and safely projected component state. Filters are OR within `entity_ids`, `entity_names` or `component_types`, and AND across those categories. Projection is read-only and bounded; `Date`, `BigInt`, `Map` and `Set` have typed JSON representations, cycles/errors/truncation have `$waica` markers, and a component may provide `inspectState()`. There is no arbitrary JavaScript evaluation or runtime mutation tool.

The snapshot also carries an `audio` section: `{ master, channels: { <name>: { volume, muted } }, playing: [{ uri, channel, scope }] }`, reporting the mixer's master volume, every channel's volume/mute (factory `music`/`sfx` plus any runtime-created channel, sorted by name), and every sound currently registered with the mixer, with its channel and `'scene' | 'session'` scope, sorted by uri then channel. Unlike the entity filters above, `audio` is emitted unconditionally — no section of the Runtime Snapshot is filterable except entities.

Read `playing` as "the mixer accepted these calls", not "these made sound". A sound enters the list when `play()` is called and leaves only once the backend reports it ended, so the list also carries a loop retained before the autoplay unlock (nothing has reached the audio device yet), a sound whose load has not resolved, and even one whose fetch is about to fail — that last one drops out a tick later. Under a Run Session the output is suspended for the session's whole life, so nothing in `playing` is ever audible there by construction; the list is still the only way to verify audio over the bridge.

Next to `audio`, the snapshot carries a `time` section: `{ pending, nextInSteps }` — `pending` counts every active `game.time` timer plus tween across both scopes, and `nextInSteps` is the smallest positive integer n such that `step { frames: n }` makes the next one run or complete, or `null` when `pending` is 0. That only holds while the Game is simulating: `step` runs zero Simulation Steps on a Game with `simulate === false`, so `nextInSteps` is still reported but never consumed by stepping in that case. Also emitted unconditionally, and present on entity-filtered snapshots too.

Next to `audio` and `time`, the snapshot carries a `ui` section: `{ shown, anchored }`. `shown` lists the screen-space UI pieces whose visibility flag is on, sorted by name. `anchored` lists every live Anchored Piece (`game.ui.attach`) in creation order as `{ piece, entity, x, y, clipped, values }`: `entity` is the anchor entity's name, kept while an instance given `seconds` outlives its destroyed entity; `x`/`y` are the whole CSS pixels the last render frame placed it at, measured from the top-left corner of the game viewport (inside any letterbox bars); `clipped` is true when its anchor point lies outside that viewport; and `values` holds only the instance's own values, after every `set`, bounded like component state (a string over 4 KiB becomes a `$waica: 'truncated'` marker; once every entity is cut, the 1 MiB snapshot cap drops instances from the end). With nothing attached, `anchored` is `[]`. An instance given `seconds` expires through a `game.time` timer, so it also counts in `time.pending` until it does. Also emitted unconditionally, and present on entity-filtered snapshots too.

Next to `ui`, an engine reporting the `camera-effects` Runtime Bridge capability adds a `camera` section: `{ shake: { x, y }, fade: { color, opacity }, flash: { color, opacity } }` from `game.cameraEffects` after the last completed step — the shake offset in world units (added to the camera only while drawing) and the Fade and Flash layers' `#rrggbb` color and opacity. Also emitted unconditionally, and present on entity-filtered snapshots too. `control_runtime` with `operation: 'scene'` stays a hard cut: it never fades.

The snapshot carries more sections, also never filtered: `scene` (the live scene's catalog name, or null), `space` (`'2d'` or `'3d'`), `view` (the orthographic camera's centre and zoom, plus `drawn`, the centre a pixel-perfect scene's frame is drawn from, or the perspective camera's pose, plus the orbit of an Orbit Camera), `lighting`, `post` and, in a 3D scene only, `physics` (`{ state, gravity, bodies }`). In a 3D scene each light's `shadows.enabled` says that it may cast a shadow and `shadows.casting` that it does now: they differ when the scene limits its lights with shadows, which `lighting.shadows.maxLights` then reports (ADR 0067). The engine README describes `lighting` and `post` under [Lighting and Post Effects](../engine/README.md#lighting-and-post-effects), and `space`, `view` and `physics` under [3D scenes](../engine/README.md#3d-scenes). It also carries `backend`, the Render Backend (`'webgpu'` or `'webgl2'`, ADR 0025), null until the renderer is ready. `start_project` waits until the Game reports one; an engine without the `render-backend` capability is not waited for. A renderer that cannot initialize fails `start_project` at once with `runtime-start-failed`, instead of waiting out the timeout. A 3D scene's physics module that fails to load also ends `start_project` at once, with an error naming the package.

`capture_screenshot` captures the canvas rectangle after browser compositing, so visible Waica HTML UI is included while unrelated full-page content and browser chrome are excluded. PNG bytes appear only in the MCP image block, never duplicated in text or structured metadata.

Full page reload reconnects to a fresh paused baseline. Runtime operations reject while reloading; a timeout, page/browser/dev-process failure or second simultaneous Game ends the session. `stop_project` and MCP transport close both clean every owned browser context and whole dev-process group; cleanup failure is reported rather than claimed as success.

## Desktop configuration

`configure_desktop` is the one editor of `src/game.json`'s `desktop` block, which `waica export desktop` reads (the MCP never runs the export):

```json
{ "project_path": "/abs/game", "fullscreen": false, "scale": 2, "steam": { "appId": 480, "achievements": ["first-kill"], "stats": ["kills"] } }
```

Every field is optional. It merges them into the block, keeps every other key of `game.json`, and returns the resulting `desktop`. `steam` merges into `desktop.steam` too, but its `achievements` and `stats` lists replace the old ones; `steam: null` removes `desktop.steam`. Before writing it checks the merged block, and on the first broken rule it writes nothing and answers `invalid-desktop-config`, naming the field in `error.field`: `scale` must be above 0, `fullscreen` a boolean, `steam.appId` a positive integer, and no id may repeat in `steam.achievements` or `steam.stats`. Without `src/game.json` (a Project marked only by its main scene) it answers `missing-game-json`. Since it overwrites values, replaces lists and deletes with `steam: null`, the tool is annotated `destructiveHint: true`.

`validate_project` holds the block to the same rules: each broken one is an error-severity `invalid-desktop-config` finding with `ref: "game.json:desktop.<field>"`. It also reads every `src/**/*.ts` for `achievements.unlock('…')`, `setStat('…', …)` and `getStat('…')` with a quoted literal id, and reports a warning-severity `unknown-achievement-id`, naming the file, for an id missing from `desktop.steam.achievements` (`unlock`) or `desktop.steam.stats` (`setStat`, `getStat`): the desktop shell sends only declared ids to Steam. A computed id is not checked, and neither is a call inside a comment; each id is reported once per file and method. Like the exporter, both read `null` as absent for the block, `fullscreen`, `scale`, `steam` and `steam.appId`. While `game.json` does not parse or the block breaks a rule, the id check waits: only the real error is reported.

## Collision-category validation

`validate_project` checks every authored `Hitbox` block in prefab props, inline scene components, changed instance overrides, and `public/waica.params.json`. Invalid `layer` values produce `invalid-collision-layer`; a non-list mask or invalid/non-string entry produces `invalid-collision-mask`; repeated exact entries produce the warning `duplicate-collision-mask-entry`. Empty masks and syntactically valid project-owned names are accepted. A scene instance does not repeat findings inherited from its prefab—the finding stays at the source that must be edited.

`validate_project` also checks each scene's `render.lighting` and `render.post` (issue #78): an Ambient Light intensity outside 0..1, an environment intensity outside 0..4, an environment `image` that is not text, an `environment` declared in a 2D scene (issue #447), a vignette intensity or radius outside 0..1, a color grade contrast or saturation outside 0..2, an exposure outside 0..8, a gamma outside 0..4, an `hdr` that is not `true` or `false` or is declared in a 2D scene (issue #434), a bloom intensity outside 0..4, radius outside 0..1 or threshold below 0, a `bloom` in a 2D scene or without `hdr: true` (issue #442), an ambient occlusion intensity outside 0..2 or radius outside 0..10, an `ambientOcclusion` in a 2D scene (issue #451), or a color that is not `#rrggbb` produces one `invalid-scene-render` error per field, naming the field and its range (for example `render.post.vignette.radius must be a number from 0 to 1; got -1.`).

It checks 2D movement params the same way (issue #286): a `Solid` whose `oneWay` is not `true` or `false` produces `invalid-solid-param` (a string such as `"false"` would be truthy at runtime), and a `PlatformerMotor` whose `maxSlope` is not a number from 0 to 89 produces `invalid-platformer-motor-param`. Like the Hitbox checks, both read prefab props, inline components and changed instance overrides, and a scene instance does not repeat its prefab's finding.

A `Tilemap`'s Tall Tiles (issue #288) are checked the same way: one `invalid-tilemap-param` error per problem, with `ref` ending in `Tilemap.tallTiles` or `Tilemap.tallLayer`, for `tallTiles` that is not a list of `{ tile, height }` with a whole `tile` from 0 and a whole `height` from 1, a tile listed twice (only its first entry is drawn), a tile outside the tileset or a stack taller than the rows above it (judged only where the same props give `cols` and `rows`, so an override that sets `tallTiles` alone is checked for its shape only), and a `tallLayer` that is not a finite number (the engine draws it as 0). A `oneWayTiles` that is not a list of whole tile numbers from 0 (issue #342) is one more, with `ref` ending in `Tilemap.oneWayTiles`: no cell would match a string such as `"2"`, so none would be one-way. A Tilemap whose entity, or an entity it hangs under, has a `scale` other than `[1, 1, 1]` or a `rotation` is the warning `tilemap-transform-ignored` (issue #386, ADR 0064): the engine draws, collides and answers cell queries on its grid whatever they are, so the finding names each one and says to set `cellSize` instead. It reads a scene's parents, a prefab's children and a scene instance whose prefab's children hold a Tilemap.

These authoring diagnostics complement the engine's quiet fail-closed runtime behavior. They do not create a layer registry, normalize values, or rewrite Project files. See `@waica/engine`'s Hitbox migration table before upgrading a Project that uses `Collectible`, `Hazard`, overlap `SceneTransition`, or `Projectile`.

## Animation clip validation

`validate_project` reports a `missing-clip` finding when a `StateMachine` state, or a component param declared `ref: 'clip'`, names an animation the sibling `AnimatedSprite` does not ship — a warning when the state falls back to its own name, an error when the clip is written out.

The check follows the active archetype's animation contract (ADR 0047). Archetypes whose characters face more than one way (top-down, isometric) declare a `DirectionalAnimation`: their sheets are named `<state>-<dir>` and the engine resolves the plain state name at runtime. Under such a contract a clip counts as present when it resolves for **every** declared direction — mirrored facings and the contract's state fallbacks included, the same rule the archetype conformance suite applies to the shipped manifests (the engine's `isPlayableClip`). An archetype that declares no contract keeps the literal check: the name must be a key of the sheet.

A clip drawn for some facings is checked facing by facing instead: each facing that plays another state's clip or nothing is a Direction Gap, reported as `missing-direction`, one finding per clip to draw, named for the facing the contract draws (in isometric, a missing `walk-ne` covers `ne` and the `nw` mirrored from it): `State "walk" has no "walk-n" clip, so facing n plays "idle-n".` A gap where another state's clip stands in is a warning; one where nothing plays is an error when the state writes its clip out and a warning when the state plays the clip of its own name, as `missing-clip` would be. A state never gets both codes.

One consequence is deliberate: a clip drawn for no facing that only resolves through a state fallback (`attack` degrading to `idle`) is accepted, so a character with no attack art is not reported here — it plays its idle instead. Once a sheet draws one `attack-<dir>`, the other facings are checked.

When the Clip Target is an `Animator` (a 3D model, ADR 0029; blends, ADR 0033), the clips are those of the `.glb` or `.gltf` its sibling `Model` names, read from the file — a project file under `src/art/`, or the archetype's own `waica:` model, read from its package's `assets/` — then those of the Animator's `animationFiles`, read the same way, plus the Animator's own blends. A state is checked against them by the same rule. The Animator's `initialClip` and `clips` override keys must name one of them, and each blend point, each layer's `clip` and each additive layer's `reference` must name a clip of one of the files; these are errors, since each name is written out. When the clips of any of the files are unknown (a file that is missing or cannot be read), these names are not checked.

## Sound reference validation

`validate_project` reports an error-severity `missing-sound` finding — symmetric with `broken-prefab-ref` — when a component param declared `ref: 'sound'` (e.g. `MeleeAttack.swingSound`, `Health.hurtSound`) names a uri that resolves to neither the active archetype's own declared sound art nor a `.ogg` file the project's build bundles from `src/art/` (see below). A non-`.ogg` file would never decode as one, so validation refuses to bless it. An unset prop reports nothing. `describe_archetype`'s `art` entries each carry a `kind: 'image' | 'sound' | 'model'`, so a caller can tell which of an archetype's stock-art uris are valid sound refs, or glTF models, without inspecting file extensions.

## Which files of src/art count

Subfolders count when the project's `src/main.ts` globs them (`import.meta.glob('./art/**/*')`, what `create_project` writes, ADR 0049): `src/art/enemies/slime.png` is then a valid reference. A project made with the older `'./art/*'` glob bundles only the files directly in `src/art/`; a reference to a nested file is reported as missing, and the message names the glob to change. Dot files, dot folders and `node_modules` never count, as Vite's glob skips them. The same set decides `missing-sound`, `missing-texture`, `missing-model` and `gltf-external-resource`.

## Texture path validation

`validate_project` reports an error-severity `missing-texture` finding, like `missing-sound`, when a texture the game could not load is authored: a `Sprite`, `AnimatedSprite` (its `extraSheets` too), `Tilemap` tileset, `ParticleEmitter` or `ParticleEmitter3D` texture, `ClickToMove.markerTexture`, any param a project component declares with `kind: 'texture'`, or the image of a scene's `render.lighting.environment`. It checks prefabs, inline scene components and instance overrides, and a prefab's finding is not repeated by its instances.

A value is valid when it is:

- empty (the flat color);
- one of the active archetype's `image` art uris, such as `waica:coin`;
- `src/art/<file>`: an image (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.svg`) the build bundles from `src/art/` (see above);
- the path Vite serves an image under `public/` at: `/img/logo.png`, `img/logo.png` or `./img/logo.png` for `public/img/logo.png`, with or without a query or fragment, percent-encoded or not. `public/img/logo.png` itself does not load and is reported. A Project that sets its own Vite `base` (a subfolder of a site) should write it without the leading slash: `/img/logo.png` then points at the site root, and the validator does not read the Vite config;
- an `http:`, `https:`, protocol-relative or `data:` url. It leaves the Project, so it is not checked.

Symlinks are followed, as Vite follows them. A `public/` that cannot be read holds no image, and the rest of the validation goes on. The match is case-sensitive on every operating system, because the published game's server is: `src/art/hero.png` for a file named `Hero.png` is reported and the message names the real file. `public/waica.params.json` overrides are not checked.

## UI piece reference validation

`validate_project` reports a warning-severity `unknown-ui-piece` finding — the same code and severity as an unknown entry in a scene's `ui` list — when a component param declared `ref: 'ui'` (e.g. `Health.damageNumber`, `Health.healthBar`) names a piece with no `src/ui/<name>.html` file. An unset prop reports nothing. A piece that some prefab or scene component names this way is attached to an entity as an Anchored Piece, whose `{{bindings}}` may be the instance's own values rather than Game stats, so its bindings are not reported as `undeclared-stat`. The same holds for the stock Anchored Pieces that `@waica/behaviors` lists in `ANCHORED_UI_PIECES` (`npc-bubble`, `interact-prompt`, `damage-number`, `health-bar`), read from the project's installed copy, even when nothing names them: `Interactable` attaches the first two by name. Every other piece's bindings are still reported, including the `npc-line` screen piece's `{{npcLine}}`.

## Scene space and 3D validation

`validate_project` checks each scene against its space and the 3D components against their rules. The engine README's [3D scenes](../engine/README.md#3d-scenes) section describes each field.

- **Scene.** `render.space` and the `camera` block against that space (`invalid-scene-render`, `invalid-scene-camera`), `render.shadows` (`invalid-scene-render`, for a `maxLights` that is not a whole number from 0 to 4 among others) and the `simulation` block (`invalid-scene-simulation`; a 2D scene may not have one). A camera `follow` that names no entity of the scene is the warning `camera-follow-unknown-entity`.
- **Entities.** Every entity's `position`, `rotation` and `scale` (`invalid-entity-transform`), and every component, inline or from a prefab, whose `static space` does not belong in the scene's space (`component-space-mismatch`).
- **Physics.** `Collider`, `RigidBody` and `CharacterMotor` params (`invalid-collider-param`, whose `layer` and `collidesWith` follow the Hitbox rules above; `invalid-rigid-body-param`; `invalid-character-motor-param`) and their composition (`rigid-body-without-collider`, `character-motor-without-body`, `mover-without-body`). A `Collider` that takes the shape of its `Model` (ADR 0070) is also `invalid-collider-param`, at `Collider.shape`, when it is a `mesh` beside a `RigidBody`, and when it is a `mesh` or a `hull` with no `Model` with a `src` on the entity; both are judged on what the entity ends up with, its prefab and overrides included.
- **Lights and shadows.** `Sun` and `SpotLight` params (`invalid-sun-param`, `invalid-spot-param`) and the shadow params of lights and models (`invalid-shadow-param`).
- **Models.** A model reference (`Model.src`, or an entry of `Animator.animationFiles`, alone or beside a bone map) that names no model the Project ships (`missing-model`), a `Model` that sets both `src` and a non-default `shape` (the warning `model-shape-ignored`), and a `.gltf` that points at files beside it (the warning `gltf-external-resource`).
- **Animator.** `animator-without-model`, `invalid-clip-fade`, `invalid-blend` and the `blend-*` checks, beside the clip checks above. Its `layers` (issue #460, ADR 0068), all of them errors: `invalid-layer`, a `layers` that is not an object of layers by name, or a layer without a list of at least one bone name, whose `clip` is not text or whose `mode`, if it has one, is not `additive`; `missing-layer-bone`, a bone its Model does not have, by the names the glb gives them or the ones three keeps; and `missing-clip`, a `clip` that none of its files has. An additive layer (issue #465, ADR 0073) may leave `bones` out, never empty, and its `reference` is checked as its `clip` is; on any other layer a `reference` is not read. The Model's bones are the ones a bone map can name, below.
- **Bone maps** (issue #449). `boneMaps` in `src/game.json` holds the maps that an entry `{ "file", "boneMap" }` of `animationFiles` names, `{ "<name>": { "hips": <the Model's hips>, "bones": { <bone of the file>: <bone of the Model> } } }`; the findings cite the Animator that uses one. Errors: `invalid-animation-file`, an entry that is neither a path nor a file with the name of a map; `missing-bone-map`, a name that `boneMaps` does not have, or has something else than an object under; `bone-map-duplicate-bone`, two bones of the file that are the same bone of the Model; and `bone-map-unknown-bone`, a map with no `hips` or with `hips` that is not a bone of the Model, a pair whose bones are in neither file, a pair that is not text, or a map written the other way round (every key is a bone of the Model and none is in the file). `bone-map-unknown-bone` is only a warning for a pair that one of the two files lacks: the map may serve characters with fewer bones, and the runtime plays without that pair. The Model's bones are the joints of its skins, or every node when it has no skeleton: another node of a skinned Model, such as its armature or a mesh, counts as one it lacks. No message suggests pairs.
- **Animation files.** Each file of an Animator's `animationFiles` against its Model, with its bones paired by its bone map, if it names one, by the engine's own rule (`pairBones`). One finding of a kind per file: `animation-file-skeleton-mismatch`, an error, when no clip of it moves a node the Model has (the names of the nodes its clips move are looked up among the Model's nodes), so none of its clips counts as one the Animator plays; the warning `animation-file-missing-bones`, which names the nodes with no counterpart in the Model and the clips that move them (they play on the rest); and the warning `animation-clip-shadowed`, which names the clips that never play because the Model or an earlier file has a clip of that name. A scene instance is checked again only when it changes `animationFiles` or its Model's `src`.
- **Root motion** (ADR 0046). A `clips.<name>.rootMotion` that is not `true` or `false` is the error `invalid-root-motion`. On a clip of the file, or of an animation file (judged by the Model's root bone, which a clip converted by a bone map moves only when the map's `hips` has a pair in the file), `rootMotion: true` warns `root-motion-without-skeleton` when the file has no skeleton, and `root-motion-without-root-track` when the clip has no position track on the root bone, the top joint of the first skinned mesh's skin, as the runtime finds it. Both clips play in place. Only the glTF document is read, never its binary data, so a clip with a root track that never moves on x and z passes here and moves the entity by nothing at run time.
- **Parents.** In either space (ADR 0050): a `parent` that no entity of the scene is named (`missing-parent`) and entities that hang from themselves through their parents (`parent-cycle`), errors, since the child then spawns as a root; a parent name several entities share (the warning `ambiguous-parent`, the child hangs from the first). A `bone` is an error (`unknown-bone`) in a 2D scene, on a parent that draws no glTF `Model` (inline or from its prefab), and when that glb's scene has no node of the name, or at the Bone Path (`Squire/hand.r`, ADR 0060; the finding lists its nodes); a name or path several nodes answer is the warning `ambiguous-bone` (the child hangs from the first, and the finding lists a path for each); a `bone` without a `parent` is the warning `bone-without-parent`. A 3D child with a `RigidBody` is the warning `parented-rigid-body`: Rapier owns its pose, so its parent does not carry it.
- **Prefab children.** A prefab's `children` (ADR 0061), in its archetype's space: `children` that is not a list, or an entry that is not an object, has no name or sets `prefab`, `overrides`, `childOverrides` or `folder` (`invalid-prefab-child`, an error); a name two children share (the warning `duplicate-child-name`); the nesting findings above, a bone checked against the Model of what the child hangs from; each child's transform (`invalid-entity-transform`) and components, checked as the prefab's own (params, refs, clips, state machine, update schedule, Door and Shooter wiring, SceneTransition, `spawner-loop`). On each instance in a scene, each child is checked as a scene entity on what it ends up with: a `childOverrides` that names no child of its prefab, or a component that child does not have, is `override-key-not-in-prefab`; what a child override changes is checked as an entity's `overrides` are (params, clips, state machine, wiring, SceneTransition); and in 3D each child's physics and Animator composition, which a child override can complete. A finding names the child as `Hero › Blade`.

## Behavior wiring validation

`validate_project` reports behaviors wired so they cannot do their job (issue #347), as warnings. A `Door` or a `Shooter` is judged on its prefab, and again on a scene entity only when the entity brings its own or changes `trigger` or `projectile`.

- **Door.** `door-interact-never-opens`: a `Door` with `trigger: 'interact'` that nothing can interact with. Only an `Interactable` the interact scan finds opens one, and only the top-down and isometric players run that scan, in 2D. So it is reported in 3D, in an archetype that registers no `Interactable` (the platformer, the third person), and without a sibling `Interactable`. The message says to set `trigger: 'touch'`, or to add the `Interactable`.
- **Shooter.** `shooter-without-projectile`: the `Shooter` never fires, because it names no `projectile` prefab, or its prefab has no `Projectile`, or that `Projectile`'s `speed` is 0 or less. `projectile-without-hitbox`: in 2D, the prefab has a `Projectile` but no `Hitbox`, so its shots stop at walls and hurt nothing. In 3D a shot hurts the body its ray reaches and needs no `Hitbox`. A prefab that does not exist is `broken-prefab-ref`.
- **Spawner.** `spawner-loop`: a prefab whose `Spawner` spawns itself, or prefabs whose Spawners spawn one another round to the first. The runtime cuts such a line where it comes round. It is reported once per loop, at the file of its first prefab in ref order. Only prefabs are read: a scene entity's `Spawner` starts a line, and the loop lives in its prefabs.

## Project module execution during validation

The `validate_project` parent owns validation and executes each direct `.ts` entry under `src/components`, then `src/roles`, then `src/states` in its own short-lived OS child. Entries are sorted within each directory and attempted sequentially, with a five-second deadline per direct entry and no aggregate timeout. The child returns only typed-reference and update-scheduling metadata; constructors, instances and methods do not cross IPC. Every validation starts fresh children, so module scope executes again and helpers imported by multiple direct entries may execute once per entry.

Module-scope code still runs with the user's local permissions. This boundary is not a filesystem or network sandbox: trusted Project code can modify files, use the network, exhaust host resources or spawn descendants. Waica force-terminates and observes only the direct validation child on timeout, request cancellation or MCP shutdown; it does not own or clean descendants deliberately spawned by Project code.

One broken entry becomes a file finding and does not prevent later entries from contributing metadata:

- `component-load-failed` means the child timed out, exited abnormally or observed a runtime defect such as invalid syntax, a broken import or a module-scope throw.
- `component-load-unsupported` means valid browser-oriented code cannot be evaluated by Node's strip-only loader; it is informational.

## Third-party archetypes

An archetype package waica does not ship works like a shipped one (ADR 0051). Install it in the Project's folder with your package manager first (`npm install waica-archetype-arena`): **waica never downloads an archetype**, and the MCP never installs anything. Then `create_project` with `archetype_package: "waica-archetype-arena"` (instead of `archetype`) writes the Project around that install: the folder may hold only `package.json`, `node_modules`, lockfiles, `.npmrc` and `.git`. The template's `package.json` replaces yours, keeping the dependency specs you installed and every field the template does not set (`packageManager`, `overrides`, a script of your own); install again afterwards for the dependencies it adds, `src/game.json` names the package as `archetypePackage` beside the `archetype` id, `src/main.ts` imports it, and its art is copied into `src/art/`.

The MCP imports the package from the Project's `node_modules` as an ES module, through its `./manifest` export, and holds it to the manifest format with the engine's `archetypeManifestProblems`: one `invalid-archetype` error names every problem, including an id a shipped archetype has or one other than the `archetype` id `src/game.json` names. A package `src/game.json` names but the folder has not installed is `archetype-package-missing`, whose message says to install it. `validate_project` reports a package `src/game.json` names but `package.json` does not declare as an error-severity `archetype-package-undeclared`, since a fresh install would drop it. `describe_archetype`, `validate_project`, the scaffolds and Run Sessions then use it as any archetype. An `@waica/archetype-*` package that is not one of the four keeps loading as before, without the format check.

A third-party archetype is code: `validate_project` and `describe_archetype` import its manifest into the server itself, a Run Session runs it in the browser, and the editor runs it in its page after asking once whether to trust it. Install only packages you trust. [docs/archetype-packages.md](../../docs/archetype-packages.md) shows how to write one, from the template in `templates/archetype`.

## Editor coexistence

The MCP and editor can edit the same files, but Run Sessions execute standalone Projects and do not integrate with editor Play or editor file watching. Reload the editor after agent edits and coordinate saves so stale editor content does not overwrite external changes.

## Running a generated Project

`create_project` returns the normal next steps: `npm install`, then `npm run dev`. Generated dependencies use the same version as the CLI release. To run against uncommitted workspace libraries, place the Project in this pnpm workspace, change its `@waica/*` ranges to `workspace:^`, and install from the repository root.
