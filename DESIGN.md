# Waica — Archetype-driven web game engine

> Status: **living draft**, last updated 2026-12-11. Decisions made on 2026-07-18 in the initial design session. Status notes, as of 2026-12-09 unless dated otherwise, mark where the shipped engine departed from the plan; the plan itself is kept as history.
> Name: **Waica**, after Ayrton's childhood dog — she's the engine's natural mascot (logo).
> Handles verified 2026-07-18: `waica` and `create-waica` free on npm (`@waica` scope with no packages), `waica` org free on GitHub, `waica.dev` / `.io` / `.games` unregistered (`waica.org` taken by an unrelated third party). The `@waica` npm scope now holds the published packages. A `waica` GitHub organization and the `waica.dev` domain were not registered: they remain a future plan, with no date set; the repository lives at `github.com/chichex/waica`.

## Where Waica stands (2026-12-09, v0.32.0)

One engine draws both kinds of scene: each scene declares its space, `2d` or `3d` (ADR 0027), and a game shows one scene at a time (ADR 0011).

**2D: three archetypes** (platformer, top-down, isometric).
- Shipped: batched sprites, directional animation contracts with mirroring, Tilemaps, y-sort (Tall Tiles included: trees and walls painted into a Tilemap sort with the sprites, ADR 0041), isometric logical coordinates, the engine's own collisions (`Solid`, `DynamicBody`, `Hitbox` with layers and a broadphase, spatial queries), 2D lights with Tilemap occlusion and Emissive drawables, camera follow, a pixel-perfect camera (ADR 0040), particles, grid pathfinding with click-to-move, one-way platforms and walkable slopes for the platformer (ADR 0036), with its feet on the slope, steep slopes that slide it down and one-way Tilemap tiles (ADR 0059), moving platforms that carry and push the player (`MovingPlatform`, ADR 0042), NPC conversations (`Dialogue`), `validate_project` checks of component texture paths (#290), animation-contract checks facing by facing in `validate_project` and the editor (`missing-direction`, ADR 0047), and 2D editing (palette, marquee selection, tilemap brush).
- Gaps with an issue: #289 lights blocked by entities and not only Tilemap walls, #291 the flip-screen archetype the editor lists as coming soon, #152 2D lighting follow-ups, #210 3D meshes in 2D scenes, #209 Rapier for 2D scenes.

**3D: one archetype** (third person).
- Shipped: a perspective camera with orbit and follow, glb `Model`s, the `Animator` (per-clip fades, 1D blends, root motion through the character controller, `clip:end`; ADR 0046), Rapier physics (loaded on demand, deterministic, with a kinematic character controller), 3D queries and sensor triggers, navigation for enemies around the fixed level (a grid on the ground plane sampled at run time, ADR 0038), sun, point and spot lights with shadows, pointer raycasts, and 3D editing (view camera, picking, transform gizmos, and a 3D prefab stage where a prefab's Model, collider, lights, clips and blends are seen on the prefab itself, ADR 0052).
- Gaps with an issue: #293 3D particles, #294 fog, skybox and environment lighting, #295 compressed glTF (Draco, KTX2, Meshopt), #296 trimesh and cylinder colliders, more than one collider per entity and joints, #292 the first-person archetype the editor lists as coming soon, #307 bloom, ambient occlusion and depth of field, #308 terrain and level of detail, #212 glb parser, #206 retargeting, #211 3D editor extras.

**Both spaces.**
- Shipped: keyboard, gamepad, mouse and touch input (on-screen Touch Controls on phones and tablets for the three 2D archetypes; the third person has no touch layout yet, ADR 0045), audio, timers and tweens, scene swaps, the HTML UI layer, camera effects, vignette and color-grade Post Effects, melee and ranged combat (ADR 0035), doors and keys (ADR 0034), save and load (Save Slots in `localStorage` on the web and in files in the desktop app, versioned and migrated, with checkpoints, pickups and room changes that autosave in every archetype's demo; ADR 0037), undo/redo in the editor, a web export for itch.io or any static host (`waica export web`, from the editor's Export button; ADR 0039), the editor on Safari and Firefox, editing the folder `waica <folder>` serves (ADR 0048), entity parenting: an entity hangs from another, or in 3D from a bone of its Model, in the scene file, the editor and code (ADR 0050), WebGPU checked as well as WebGL2: pull request CI asserts every pixel check, shadows included, on WebGL2 (ADR 0054), the benchmark has WebGPU baselines, and a release first passes the WebGPU Release Gate, every e2e check and benchmark counter on both backends on the benchmark host's GPU (ADR 0053), and archetypes from packages waica does not ship, which a Project names in `src/game.json` and the editor and the MCP load from its own install (`templates/archetype` is the template; ADR 0051).
- Gaps with an issue: none. A GPU in CI is the user's call (ADR 0053 weighs the options).
- Product gaps with an issue: #302 a small game made and published with waica (dogfooding).

Each open issue carries a priority label, `tier-1` to `tier-3` (§9 **Next**).

## 1. Vision

An **open source (MIT)**, **web-first** engine for **2D and 3D** games, centered on user experience. Not a blank canvas: an engine **opinionated through game archetypes** that guides you to build what you actually need, with a clean exit to real code (TypeScript) when you want off the rails.

Explicit anti-goal: **not** being "Godot but web". Godot optimizes for generality (any possible game) at the cost that everything requires decisions and the entry curve is enormous. We optimize the happy path of concrete genres, with the hood open.

## 2. Product thesis: archetypes

The creation flow defines the product:

1. You pick **2D or 3D**.
2. You pick the **archetype** (genre + camera): platformer, top-down, isometric, flip screen, … (3D: third person, first person, …).
3. That choice **configures everything**: movement model, animation contract, physics, camera, input map, the assets the engine asks you for, and even the editor UI's vocabulary.

Examples of the cascade effect:

- **Isometric** → 8-direction movement → the engine asks you for 8-direction animations (and mirrors NE→NW when the asset is missing).
- **Top-down** → 4-direction movement → `idle/walk × N/S/E/W` animations, tile collision, no gravity. *Status 2026-12-09: the shipped top-down moves in 8 directions and faces 4, with west mirrored from east.*
- **Platformer** → left/right with automatic flip → `idle/run/jump/fall` clips, tuned gravity, camera with deadzone and lookahead.
- **Flip screen** → camera cuts at the screen edge (NES Zelda style).

Golden anti-trap rule: an archetype **is neither a boilerplate generator nor an engine fork**. It's a **living declarative package on top of the generic core**. If it were a template that vomits code at you, the user would be on their own after the first change (the RPG Maker cliff). Since it's living configuration, tweaking a slider and rewriting the behavior are the same system.

Pattern references: **GB Studio** (scene types that define controls and physics — living proof that it works, limited to Game Boy), **RPG Maker** (the power of a single archetype, and the ceiling of having no exit to code).

## 3. The three user levels (no cliffs)

1. **Rails**: you follow the archetype, tune parameters with sliders, replace placeholders with your art.
2. **Composition**: you mix and configure behaviors from the library, add entities of your own.
3. **Code**: you write your behaviors in TypeScript (embedded Monaco, hot reload).

The level-1 "jump height" slider edits the same TS behavior you could rewrite at level 3. Always the same project; never "export and never come back".

Strategic bonus: archetypes provide **semantic context for AI agents** ("this is a platformer; the player has these behaviors") — "add a double jump" works much better with that vocabulary. Plain-text project + small typed API + headless CLI = the most comfortable engine to work on with AI. None of the big ones has this as a founding principle.

## 4. Anatomy of an archetype

An archetype is a declarative (npm) package containing:

- **Preconfigured behaviors** with curated *game feel* defaults (e.g. platformer: coyote time, jump buffering, acceleration curves — what a beginner doesn't know they need).
- **Animation contract**: which clips each character needs; the editor shows the gaps ("you're missing walk-NW") and applies fallbacks (automatic mirroring).
- **CC0 placeholders** (e.g. Kenney): the game works from minute zero; the user replaces them piece by piece. There's never an empty screen.
- **Default input map** (WASD/arrows/gamepad pre-mapped).
- **Genre physics and camera presets**.
- **Initial scene/project template**.
- **Editor UI specialization** (vocabulary, panels, wizards with animated mini-demos).

The format is open so the community can publish archetypes of their own (shoot 'em up, roguelike deckbuilder, point & click, …).

Status (2026-12-11): the shipped format is ADR 0002's `ArchetypeManifest` (scenes, registry, palette, prefabs, art, entity icons, bindings, action labels, bundle, an optional directional animation contract and music). The project template lives in the editor (`packages/editor/template/`), filled from the archetype's demo or blank scene. The editor specializes itself from the manifest (palette, entity icons, action labels, default controls and the registry's components); there are no archetype-specific wizards or animated mini-demos yet (the new-project picker has the same two steps for every archetype). The editor and `validate_project` check a character's clips against the contract facing by facing (#202, ADR 0047): the inspector says `missing clips: walk-n`, the animation editor's checklist shows each facing drawn, mirrored or standing in, and `validate_project` reports `missing-direction`; there is no CLI importer, since the editor slices sheets into clips and an agent writes them through the MCP. A community archetype plugs in without a change to waica (2026-12-11, #303, ADR 0051): every manifest declares its format (`waicaArchetype: 1`) and its space, the engine's `archetypeManifestProblems` names what a manifest breaks, and a Project names a package waica does not ship in `src/game.json` as `archetypePackage`. The editor loads it from the Project's own `node_modules` (through the folder handle, or the CLI's read-only package route for a Served Folder) after asking whether to trust its code; the MCP imports it from the same install and creates a Project around an installed package (`create_project` with `archetype_package`). Nothing is fetched from the network. The editor's new-project picker still lists only the shipped archetypes. `templates/archetype` and [docs/archetype-packages.md](./docs/archetype-packages.md) show how to write one.

Launch strategy: **2 excellent archetypes > 6 mediocre ones**. Each archetype is curated game design, not just code.

## 5. Competitive map and the gap (July 2026)

| Project | What it is | Its weakness |
|---|---|---|
| Godot | Dominant open source, desktop-first | Not web-native; enormous entry curve |
| GDevelop | Open source, web+desktop editor, no-code; since 5.6 (Dec 2025) with a real 3D editor and Jolt physics | Code = second-class citizen; event-sheets first; 2 renderers (Pixi+three) |
| Construct 3 | The reference in editor-in-browser UX | Closed, subscription |
| PlayCanvas | MIT 3D engine; editor frontend opened (Jul 2025) | The editor depends on their SaaS backend |
| three.js / Babylon | Render infrastructure | Not engines with an editor |
| Phaser | Popular code-first 2D | No 3D; separate editor |
| GB Studio | Archetypes done right, MIT | Limited to Game Boy |

**The empty quadrant we occupy**: code-first TS + an editor that lives in the browser and is local-first (your files, your git, no account, no backend) + unified 2D/3D + fully open source + **opinionated archetypes as a first-class concept**.

## 6. Decisions made

| # | Decision | Choice | Why |
|---|---|---|---|
| 1 | Editor strategy | Browser-first, local-first; packageable to desktop later | Market gap; "open a link and edit" |
| 2 | Render base | three.js — WebGPU with WebGL2 fallback, **a single 2D+3D pipeline** | 2D = quads + orthographic camera (like Unity: Hollow Knight/Cuphead); avoids maintaining 2 renderers like GDevelop; lights/post/2D+3D mixing for free (as of 2026-12-09 a scene is either 2D or 3D, ADR 0027; 3D meshes inside 2D scenes are issue #210); three stays an implementation detail behind the engine API (reversible) |
| 3 | User scripting | First-class TypeScript + parameterizable behaviors | Covers beginner to pro; 80% of visual scripting's value at 20% of its cost; AI-friendly |
| 4 | Initial scope | Unified 2D+3D core; first polish on 2D | Avoids the "2D first, 3D impossible later" rewrite |
| 5 | Product thesis | **Archetype-driven engine** ("rails with the hood open") | See §2 |
| 6 | Object model | Entity + Components (Unity-like) | Archetype = entities with plugged-in behaviors; maps 1:1 to the inspector; familiar |
| 7 | License | MIT | The niche's norm (three, Phaser, GB Studio); maximum adoption |
| 8 | First archetype | **Platformer** | The "my first game" genre; cheap assets (2 directions + flip); where game feel shines brightest |
| 9 | Milestone 1 shape | Game + **inspector overlay** (not the full editor yet). *Superseded: the editor was pulled forward on 2026-07-18, before milestone 1 closed, and the overlay was dropped on 2026-07-29 (§8 status).* | Validates the play-tweak-save magic without the editor's cost |
| 10 | Name | **Waica** | Short, pronounceable in Spanish and English, with a real story behind it and a mascot included; npm/GitHub/domain handles free |

## 7. Tech stack

- **Language**: TypeScript everywhere (engine, editor, user games).
- **Render**: three.js (WebGPU → automatic WebGL2). Sprites via instancing/batching + atlases; pixel-perfect with NearestFilter and snapping; 2D layers with renderOrder; SDF text (troika). Status (2026-12-10): pixel art samples with NearestFilter (a sprite's `pixelArt`), and a scene with `render.pixelPerfect` draws its camera from whole pixels of its frame while the simulated camera stays smooth; under a fixed `resolution` that frame is drawn at the resolution and scaled by whole numbers (issue #287, ADR 0040). Sprites are not snapped one by one. SDF text was set aside: entity-anchored text and UI are HTML over the game view (ADR 0018).
- **Physics**: Rapier (Rust→WASM, Apache-2.0) — 2D and 3D with the same API; character controller for the platformer. Status (2026-12-09, ADR 0028): only 3D scenes simulate with Rapier (`@dimforge/rapier3d-deterministic-compat`, loaded on demand, with its kinematic character controller). 2D scenes keep the engine's own `Solid`/`DynamicBody`/`Hitbox` solver, and the platformer moves through `PlatformerMotor`. Rapier for 2D scenes is issue #209.
- **Audio**: Web Audio API behind a thin layer.
- **Dev**: Vite (dev server + behavior HMR); the overlay persists changes to disk via a dev-server plugin (File System Access API arrives with the standalone editor). Status: the overlay and its plugin were dropped (§8 status); the editor reads and writes the project folder through the File System Access API (Chrome and Edge), and, in any browser, Safari and Firefox included, through the `waica` CLI's localhost server when it was started on that folder (`waica <folder>`, ADR 0048).
- **Project format**: JSON/plain text, git-friendly, clean diffs.
- **Export**: HTML = static bundle. Steam/Epic = Electron + steamworks.js. Mobile (future) = Capacitor. Status (2026-12-11): the web build plays on phones and tablets with on-screen Touch Controls (ADR 0045), which a Capacitor app would show as well; the Capacitor export itself is still future.
- **Repo**: pnpm monorepo + Vitest + Playwright; changesets for versioning. Status: Playwright is `playwright-core` driving Chrome and the exported Electron app, with no Playwright test runner. There are no changesets: the seven published packages move in lockstep on one version, released by pushing a `vX.Y.Z` tag.

Target monorepo structure (milestone 1 can start with fewer packages and split when it hurts):

```
packages/
  engine/            # core: loop, scene, Entity+Components, assets, input, audio
                     # + render (three) + physics (Rapier) — split later if it grows
  behaviors/         # library: PlatformerMotor + state sets, Patrol, Health, Spawner…
  archetype-platformer/  # the first archetype (the archetype format is born here)
  overlay/           # in-game inspector overlay: edits behaviors live + persists
  create/            # create-waica: archetype wizard (`npm create waica`)
  exporter-html/     # static build
examples/            # includes a 3D smoke test of the unified core
docs/                # living docs with runnable examples
```

Actual structure (2026-12-09): `overlay/` and `create/` (as `create-waica`) were dropped (§8 status), and `exporter-html/` was never created: a project's `npm run build` is its static export, and `waica export web` builds it with relative URLs for itch.io (ADR 0039). `packages/` holds `engine`, `behaviors`, the four `archetype-*` packages (platformer, top-down, isometric, third person), `editor` (which owns the project template), `mcp`, `cli` (the `waica` binary, including `waica export web` and `waica export desktop`), `lint` and `bench`. `lint` and `bench` are never published; `editor` and `mcp` are private too, but ship inside the CLI. `examples/` has one example per archetype, with `examples/third-person` in place of the 3D smoke test. `docs/` holds the ADRs, the coding policies and the desktop and web export guides. [AGENTS.md](./AGENTS.md) keeps the current table.

## 8. Milestone 1 — "Platformer end to end" (definition of done)

1. `npm create waica` → wizard: name, archetype (platformer; the rest "coming soon"), pixel art? → generated project.
2. `npm run dev` → in the browser: a **playable platformer with CC0 placeholders**: run, jump (coyote time + jump buffering), platforms, coins, one enemy, death/respawn, a couple of level screens.
3. **Overlay** (`~` key): entity tree + behavior parameters editable live (sliders) + **persistence to the project** through the dev server.
4. **Hot reload** of the user's TS behaviors.
5. `npm run build` → static folder ready for itch.io / any hosting.
6. `examples/` includes a minimal 3D scene using the same core (smoke test of the unified design; not a user feature yet).

Out of milestone 1 (explicit): visual level editing (template levels ship as JSON assets; Tiled import as a bridge for technical users). Visual editing arrives with the editor.

Status (2026-12-09): milestone 1 shipped in a changed shape. The playable platformer (2) and the static build (5: the project template's `npm run build` is `vite build`) shipped; since 2026-12-10 `waica export web` writes that build with relative URLs, zipped for itch.io (#306). The editor was pulled forward on 2026-07-18 ("the app first", §11). The `create-waica` wizard (1) and the overlay (3) were built on 2026-07-18 and dropped on 2026-07-29 as unused: the editor's new-project flow (2D or 3D, archetype, name, demo or blank start) took over the template, and the MCP's `create_project` creates projects too. `create-waica` was never published to npm. User TypeScript (4) runs in the editor since 2026-07-28 ("Play runs your code", §11). The 3D smoke test (6) shipped as `examples/smoke-3d` on 2026-10-08 and gave way to `examples/third-person` on 2026-10-13. Visual level editing arrived with the editor; no Tiled import was built.

## 9. Roadmap

- **H1**: platformer end to end (§8). *Status 2026-12-09: delivered in a changed shape (§8 status); fully reactive Sprite props remain open (§11).*
- **H2**: local-first web editor — the game as viewport, hierarchy, a real inspector, level/tilemap editing, play-in-editor; File System Access API (fallback for Safari/Firefox). *Status: done, pulled forward before H1 closed (Editor v0 on 2026-07-18; tilemap brush 2026-08-22, #51; 3D scene editing 2026-10-13, #173; a 3D prefab stage 2026-12-11, #297, ADR 0052). The Safari/Firefox fallback shipped on 2026-12-11 (#305, ADR 0048): the `waica` CLI reads and writes the folder it was started on for the editor, so any browser edits the Project's plain files in place.*
- **H3**: second archetype (**top-down**) → forces generalizing the archetype format (only with two examples do you know what to abstract). 4-direction animation contract with mirroring. *Status: done. ADR 0002's standard `ArchetypeManifest` came first (2026-08-04); the top-down foundations with the `n/s/e/w` directional contract, west mirrored from east, landed 2026-08-10 (#42), and `@waica/archetype-topdown` on 2026-08-15 (#45).*
- **H4**: desktop export (Electron + steamworks.js), expanded behavior library, animation-contract tooling. *Status: desktop export done 2026-10-15 (#200, `waica export desktop`, see [docs/desktop-export.md](./docs/desktop-export.md)); the expanded behavior library (#201) shipped in four parts (pickups with doors and keys, ranged attacks, spawners, dialogue), and moving platforms followed in #315 (2D, ADR 0042); animation-contract tooling done 2026-12-11 (#202, ADR 0047): `validate_project` and the editor check each facing of a character's clips against the archetype's contract, and the archetype's own glb models against their states.*
- **H5**: first 3D archetype (third person), glTF pipeline, 8-direction isometric. *Status: done. Isometric shipped 2026-08-22 (#52). The glTF pipeline came with the 3D trunk's `Model` (2026-10-09, #154) and the `Animator` (2026-10-12, #166). `@waica/archetype-third-person` shipped 2026-10-14 (#181). 3D shadows (#203), spot lights (#204), per-clip fades with 1D clip blends (#205) and root motion (#207) followed.*
- **Next** (as of 2026-12-10): #302, a small 2D game made and published with waica; the one-way platforms and slopes (#286) and the moving platforms (#315) it needs have shipped. After it, the tier label on each open issue sets the priority: `tier-1` blocks real games (none is open besides #302 itself), `tier-2` is workable today but costs every time, `tier-3` is scale and polish. What the #302 game shows moves issues between tiers. #151 and #262, the CI bugs on the WebGPU leg, were traced by #304 to one cause (ADR 0053), and both are closed: #151 is fixed, and since 2026-12-12 pull request CI runs no WebGPU leg (#335, ADR 0054), so the pinned Chrome moves once CI's WebGL2 e2e passes on a new build, and WebGPU is checked by the WebGPU Release Gate before a tag. The labels replace the grill order of issue #213 (closed 2026-12-10), whose first four items (#200, #203, #204, #205) were delivered.
- **Ongoing**: living docs, templates, time-to-first-game < 5 min, an archetype community (third-party archetype packages load in the editor and the MCP since 2026-12-11, ADR 0051; [docs/archetype-packages.md](./docs/archetype-packages.md) shows how to write one).

Cross-cutting strategy: **every layer useful on its own** (the framework works without the editor; the overlay, meant to work without the full editor, was dropped, §8 status) and **dogfooding** — making real games with the engine at every milestone.

## 10. Honest limits / non-goals

- **Consoles**: Switch/PlayStation have no official path for web tech; Xbox is possible via UWP/WebView2 with limitations. We promise: web, Steam, Epic, Itch, mobile. Not consoles.
- **Performance**: JS + WebGPU covers ~95% of indie games; AAA is not the target.
- **v1 does not include**: visual scripting (to evaluate post-editor), multiplayer, an asset store.
- The full editor is ~80% of the total effort: hence the planned order runtime → overlay → editor (in practice the runtime, the overlay and the editor were all built on 2026-07-18, in that order, and the overlay was dropped on 2026-07-29, §8 status).
- Adoption is won by templates, docs and time-to-first-game — not by the technical core.

## 11. Pending

Pending as of 2026-12-11 (v0.32.0): the open issues, by tier label (§9 **Next**); and, with no issue yet, fully reactive Sprite props (an open box below) and the `waica` GitHub organization and the `waica.dev` domain (no date set). The checked boxes are a dated log of what got done.

- [x] **Project name**: Waica (2026-07-18).
- [x] `git init` + public repo: `github.com/chichex/waica` (2026-07-18; migrate to the `waica` org once it's reserved).
- [x] Monorepo bootstrap (2026-07-18): `engine` (loop, Entity+Components, input, Sprite, Solid), `behaviors` (`PlatformerMovement` with coyote/buffer/jump-cut/squash, `CameraFollow`), `archetype-platformer`, `overlay` (in-game inspector with persistence; round-trip verified with a real browser).
- [x] **Publish to npm** (2026-08-05): `@waica` org created on npmjs; `@waica/engine`, `@waica/behaviors` and `@waica/archetype-platformer` hand-published at 0.3.0 to bootstrap their Trusted Publisher config, and the CLI renamed from `@chichex/waica` to `@waica/cli` so everything lives under the org. Releases now go out through a `vX.Y.Z` tag, all four packages in lockstep on one version (seven since the top-down, isometric and third-person archetypes were first published to npm on 2026-08-21, 2026-08-22 and 2026-10-14). `@waica/editor` and `@waica/mcp` stay private — they ship inside the CLI. Still open: `waica` org on GitHub, and registering `waica.dev` (optionally `.io`/`.games`).
- [x] Animation contract v0 (2026-07-18): `AnimationContract` + `resolveClip`/`missingClips` with fallbacks, `AnimatedSprite` (grid spritesheet, pixel-perfect), `PlatformerAnimator` (state→clip) and the mascot's placeholder spritesheet generated by script (`scripts/generate-dog-sheet.mjs`, since replaced by `scripts/generate-sprites.mjs`). Vitest running (14 tests). Verified e2e with a browser: idle→jump→fall→idle cycle and automatic flip.
- [x] Full archetype gameplay (2026-07-18): trigger system (`Hitbox` + `onCollide` hook in the core), `Collectible`/`Patrol`/`Hazard` (Mario-style stomp)/`Respawnable` behaviors, a level with a pit, coins and slimes (script-generated sprites), coin HUD. 22 unit tests; verified e2e: collecting, side damage→respawn, stomp and death by falling.
- [x] `create-waica` wizard (2026-07-18): CLI with @clack/prompts (bare = interactive; `create-waica <dir>` = power-user), full template, and the packages converted to **publishable** (tsc build to dist/ + d.ts, dual dev/publish exports via publishConfig, v0.1.0). Verified e2e with `pnpm pack` tarballs: the generated project installs, typechecks, builds and runs with the overlay. Manual pending: walk through the interactive flow once in a real terminal (rendering is verified; expect couldn't automate clack). Moot: `create-waica` was dropped unpublished on 2026-07-29 (§8 status).
- [x] **Editor v0 — H2 kicked off** (2026-07-18, priority redefined by Ayrton: the app first): scenes serialized to JSON (`loadScene` + registry in the engine; `src/scenes/main.scene.json` as each project's source of truth), and the `@waica/editor` app (React + Monaco): create a project in a real folder (File System Access) / open / in-memory demo, file tree, entity hierarchy, viewport with selection + drag + pan + zoom + gizmo, draggable palette, full inspector (props, add/remove components, rename, delete), play-in-editor with a restoring Stop, autosave, and the Monaco code editor. Verified e2e with a browser: dragging persists to the JSON, dropping creates entities, play collects the created coin (🪙 1), Monaco shows the updated JSON. Manual test pending: the real-folder flow (the picker isn't automatable headless).
- [x] **Character FSM v1 — runtime** (2026-07-21): `StateMachine` component in the engine as the single owner of a character's frame (states + transitions as prefab data; triggers `input:`/`timer:`/`signal:`, `'*'` wildcard, chained same-frame transitions; entering a state plays the clip of its name with per-state override). State code lives in named logic sets (`defineStates`, merging = extending), with per-instance `fsm.on()` as escape hatch and did-you-mean errors for unknown sets. `PlatformerMovement`+`PlatformerAnimator` replaced by the passive `PlatformerMotor` (same game feel, now methods states call; coyote/buffer tick in the set's `'*'` always-hook) + the `platformer` set (idle/run/jump/fall sharing one body update that reports signals). Projects register states from `src/states/*.ts` (glob in main.ts). Verified e2e in a real browser: idle→run→dashing (KeyE, `vx=30`, gravity off)→run, jump→fall→land, hazard hurt→respawn — zero console warnings. 182 tests green.
- [x] **Character FSM v1 — editor** (2026-07-21): StateMachine card in the inspector (logic as dropdown of registered sets + custom, initial picker, state list with plain-language ⚠/ⓘ tooltips: missing clip, broken transition, where the code runs) and a state modal (rename with graph-wide retarget, clip override, transitions as three dropdowns — key press from the project's actions / after-seconds / signal). "Create code file" scaffolds a working starter into `src/states/<state>.ts` (platformer template uses the motor); the Explorer Components panel gained a State logic group that opens those files in editable Monaco; the Controls editor gained add/remove custom actions with key capture. The slime joined the system: `Patrol` became passive (`step(dt)`) driven by the new `patroller` set, so every shipped character now runs through a StateMachine. Adding a state auto-opens its modal — the warnings are the user's checklist. Verified e2e in a real browser (demo project): create `dashing` from the card, pick clip/timer via dropdowns, scaffold the code file, add the `dash` action bound to E, wire `key press: dash → dashing` on idle, play-in-editor clean. 195 tests green.
- [x] **Character roles — the behavior remodel** (2026-07-24): a character's behavior is now one answer to "what is this character?" — its **Role**. The FSM's opaque `logic` dropdown (a genre name pointing at invisible code that secretly needed a hand-added Motor) became a role registry in the engine: `defineRole(name, { description, driver, graph, states })`, with `platformer`→**`player`** renamed at every level (UI, prefab JSON `role:`, `defineStates('player')`, scaffolds). Characters are **born whole** — the creation flow asks the role (preselects `player` until the project has one) and installs graph + driver together; switching role swaps the full package behind a confirm that spells out exactly what changes (Cancel = nothing). Each role explains itself: descriptions show in the creation picker, the Role card and the switch confirm. The driver card renders nested under the Role card — one visible package. Custom roles are the level-3 exit: scaffold `src/roles/<name>.ts` from the Role dropdown (self-registers in the game; the editor lists it after TS hot reload lands). `missingDriver` demoted from assembly instructions to a hand-edited-JSON safety net. The registry is N roles : 1 driver by design — next roles it already supports: **walker** (goomba: shares PlatformerMotor with player, AI intentions instead of input), **chaser**, **flyer**.
- [x] **Editor next**: HTML export from the editor (2026-12-10, issue #306, ADR 0039). The toolbar's **Export** button opens one modal for the web (the default) and the desktop; the web target shows `npx @waica/cli export web .`, which runs the Project's own `vite build` with relative URLs and writes a folder and a zip with `index.html` at its root, ready for itch.io ([docs/web-export.md](./docs/web-export.md)). Done before it: undo/redo and multi-selection (2026-07-21); user assets (project art import 2026-07-20, packed-sheet slicing 2026-07-24, later `.ogg` sounds and `.glb`/`.gltf` models); and user code in the editor ("Play runs your code", 2026-07-28: the Monaco TS worker the editor already ships transpiles it, not esbuild-wasm; components re-run after a save and rebuild the viewport, states and roles run on each Play).
- [x] **Editor on Safari and Firefox** (2026-12-11, issue #305, ADR 0048): `npx @waica/cli my-game` serves the editor and that folder's files, which the CLI reads and writes for it through a file API on its loopback server, confined to the folder (symbolic links included) and refused to any page it did not serve. The editor opens the folder's Project on load, or creates one in it while it is empty, and its toolbar names the Storage Mode: your folder, a folder via the waica CLI, or the in-memory demo. Verified in Chrome with `showDirectoryPicker` removed (`pnpm test:e2e --group editor`); Safari and Firefox themselves were not driven.
- [x] **Entity parenting** (2026-12-11, issue #299, ADR 0050): an entity hangs from another (`"parent"` in its scene entry, `entity.attach`, `game.spawnPrefab(ref, { parent })`), or from a node of its parent's glb (`"bone"`), keeping a local transform the engine places in the world after each step's updates, after its physics and before each frame; `entity.position` stays the world one. A 2D child with a Solid carries riders, a 3D child's fixed Collider follows, a 3D child with a RigidBody is left to Rapier. Destroying a parent destroys its children, and Saves name entities by their path. The editor nests the outliner, reparents by drop or from the inspector and drags a child in its parent's frame; `validate_project` reports missing parents, cycles and unknown bones. The third-person demo's Gate skeleton holds a sword hung from `handslot.r`.
- [x] **2D children mirror, and repeated bones** (2026-12-13, issue #361, ADR 0060): a 2D parent whose sprite draws flipped (a directional clip's mirror) mirrors the frame its children hang in, so a held sword crosses to the side the character faces, turns and draws mirrored, and its own children follow; a parent turned by a negative x scale did so already. A bone the glb repeats is named by a Bone Path (`"Squire/hand.r"`), and `validate_project` warns `ambiguous-bone` with a path for each node.
- [x] **Prefab children** (2026-12-13, issue #362, ADR 0061): a prefab holds child entities, a flat list beside its components like a scene's entities, and every instance spawns them hanging from it (a scene's entry, `spawnFromJson`, `game.spawnPrefab`) and destroys them with it; `childOverrides` overrides a child's props by name. The Explorer lists them, read-only, under the open prefab and each instance; a click on one selects its instance, and the 3D Prefab Stage frames the whole group. `validate_project` checks them as a scene's entities (`invalid-prefab-child`, `duplicate-child-name`, the nesting findings). The third-person skeleton prefab holds the sword, so every skeleton holds one, and the Gate's blade is gilded by a child override. Left out: a prefab inside a prefab, and editing children in the editor.
- [x] **Mirrored bodies** (2026-12-13, issue #378, ADR 0062): a 2D Hitbox's, Solid's or DynamicBody's x offset and polygon mirror across its entity's origin while the entity is mirrored (a negative world x scale or a Clip Target drawn flipped, not both), so a sword's box turns with the character that holds it and a ramp placed with a negative x scale rises the way it is drawn. A child's Solid crosses through `moveSolid`, carrying what stands on it; the editor draws and edits a mirrored box where it collides. No stock body changes. Left out: a body that scales or turns with its entity, an opt-out and a vertical mirror.
- [x] **3D prefab stage** (2026-12-11, issue #297, ADR 0052): a 3D archetype's prefab opens alone at the origin of a 3D scene, through the same 3D edit view as a scene: the Editor Camera frames it once its Model has a size and orbits it over the grid, its collider and lights draw their helpers, a key light shades it while it brings no light of its own, and its blends and its glb's clips (the Animator card's **Preview clip**) preview on the prefab itself. A 2D archetype keeps its 2D stage. Verified in the third-person demo's Knight and torch (`pnpm test:e2e --group editor`, WebGL2 pixels); none of #211's extras fell out of it.
- [x] **WebGPU checked as well as WebGL2** (2026-12-11, issue #304, ADR 0053): CI's WebGPU leg lost its device at the first frame because headless Chrome's GPU process had no Vulkan (the blank frames of #151); it now draws on Vulkan on SwiftShader, so every pixel check, shadows included, runs on both backends. The benchmark has WebGPU baselines, whose counters equal WebGL2's, and before a tag a person runs the WebGPU Release Gate on the benchmark host's GPUs (`pnpm test:e2e --gpu --webgpu-shadows`, `pnpm bench --backend=both --gpu --check`). A GPU in CI is the user's call. Since 2026-12-12 (ADR 0054) pull request CI runs the e2e on WebGL2 only: headless WebGPU on SwiftShader proved flaky, so before a tag WebGPU is checked by the Release Gate.
- [ ] **Milestone 1 remaining**: fully reactive Sprite props (size, color and offset update the live quad; a texture change still needs a rebuild, the `TODO(H1)` in `packages/engine/src/components/sprite.ts`). Done: the 3D smoke test of the unified core (§8 status) and the migration to WebGPURenderer with a WebGL2 fallback (ADR 0025).
- [x] Define v0 of the archetype manifest format (born with `archetype-platformer`, generalized in H3). Done 2026-08-04 (ADR 0002): every `@waica/archetype-*` package exports a standard `ArchetypeManifest` as `ARCHETYPE`, generalized through top-down in H3, then isometric and third person.
- [x] **Archetypes from third-party packages** (2026-12-11, issue #303, ADR 0051): the manifest has a format version (`waicaArchetype: 1`) and a space, checked by the engine's `archetypeManifestProblems`; a Project names a package waica does not ship as `archetypePackage` in `src/game.json`, and the editor (picked folder, Served Folder or memory) and the MCP load it from the Project's own install, never the network, with the editor asking once whether to trust its code. `templates/archetype` (`waica-archetype-arena`) is the template and the test fixture; verified by unit tests and the `editor` group of `pnpm test:e2e`, which creates, validates, plays and opens it.
- [x] Pick the CC0 placeholder set (candidate: Kenney) and the animation-contract naming convention. Done: the platformer keeps its own script-generated pixel art (`scripts/generate-sprites.mjs`); top-down uses CC0 Kenney packs (2026-08-10), isometric CC0 Puny Characters and other CC0 kits (2026-08-22), third person CC0 KayKit (2026-10-13), each credited in its package's `assets/ATTRIBUTION.md`; directional clips are named `<state>-<dir>` (top-down foundations, #42, 2026-08-10).
