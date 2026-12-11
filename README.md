# Waica 🐕

**An archetype-driven, open source game engine for the web.**

Pick what you're making — a platformer, a top-down adventure, an isometric game, a third-person 3D adventure — and Waica sets up the movement, the camera, the physics and the exact animations you'll need. Opinionated rails for the common 90%, a real TypeScript engine underneath for everything else. 2D and 3D, one core.

**Status: the editor is the center of the product, and it edits all four archetypes on one core — three in 2D, third-person in 3D.** The platformer keeps its factory game feel — coyote time, jump buffering, jump cut, squash & stretch — and characters are data-first: states and transitions live in the prefab JSON, behavior code lives in **roles** (`player`, `patroller`, `chaser`, `npc`, `enemy`, or your own scaffolded into `src/roles/`). A project is plain files — scenes, prefabs, controls, stats and UI pieces are JSON/HTML you can read, hand-edit and commit. Waica is pre-1.0: a minor release may break projects created with the previous one, and individual breaks are not announced until 1.0. Each open issue carries a priority label, from `tier-1` (blocks real games) to `tier-3` (scale and polish), and [DESIGN.md](./DESIGN.md#9-roadmap) §9 names what comes next.

- Design doc: [DESIGN.md](./DESIGN.md)
- Stack: TypeScript · three.js (WebGPU, with a WebGL2 fallback) · Rapier (3D physics) · Vite
- Exports: web: `waica export web` builds a static HTML game with relative URLs, a zip ready for itch.io or any static host ([upload guide](./docs/web-export.md)); and desktop: `waica export desktop` packages an unsigned Electron app for Linux, Windows and macOS, with opt-in Steam achievements ([signing and store upload](./docs/desktop-export.md): Steam, itch.io, Epic)
- License: MIT

Named after a childhood dog. She was a good girl.

## The Editor

```bash
npx @waica/cli   # no clone needed — serves the editor and opens your browser
```

Or install it globally to keep the `waica` command around:

```bash
npm install -g @waica/cli
waica
```

> Published as `@chichex/waica` up to 0.3.0, before the `@waica` org existed.
> Those versions are deprecated. The name's last version, 0.3.1, ships no editor: it only points to `@waica/cli`. Switch to `@waica/cli`.

Or from a checkout:

```bash
pnpm install
pnpm editor
```

The Waica Editor runs in your browser, local-first: create a project into any empty folder (File System Access API) from an archetype — demo level or blank chassis —, drag pieces from the palette into the viewport (grid, pan/zoom, multi-select, undo/redo), edit every component param in the inspector, wire state machines and animations in their own panels, bring your own art (with spritesheet detection), manage per-project controls and stats, press **Play** to test in place, and edit the code with Monaco. A 3D scene is edited through the editor's own orbiting camera, with transform gizmos, helpers for the camera, lights and colliders, and the glb's clips listed in the Animator's fields. **Export** writes the command that builds the game for the web (`waica export web`, a zip ready for itch.io) or packages it for the desktop platforms you pick (`waica export desktop`). Scenes are plain JSON in your project — what you edit is what you commit.

## Run the example

```bash
pnpm dev             # platformer archetype — ← → move · space jump
pnpm dev:topdown     # topdown archetype — arrows/WASD move · E interact
pnpm dev:isometric   # isometric archetype — screen-relative arrows/WASD or click to move · E interact · X/J attack
pnpm dev:third-person  # third-person archetype — click to look around · WASD move · Space jump · J attack · Shift run · C roll
```

## Packages

| Package | What it is |
|---|---|
| [`@waica/engine`](./packages/engine/README.md) | Core: game loop on fixed Simulation Steps, Entity + Components, scene JSON + prefab registry, `StateMachine` + role registry (`defineRole`/`defineStates`), input actions (keys, mouse buttons, gamepad) and the pointer, scene camera, stats, timers, audio, camera and post effects, HTML UI layer, the host platform seam (quit, fullscreen, achievements), `THREE` re-export. 2D scenes: `DynamicBody`/`Solid`/`Hitbox` collisions, sprites + animation contracts, Tilemaps, 2D lights, particles. 3D scenes: glTF `Model`s with an `Animator` (fades, blends), Rapier `Collider`/`RigidBody` physics, an orbit camera, `Sun`/`PointLight`/`SpotLight` with shadows |
| [`@waica/behaviors`](./packages/behaviors/README.md) | Curated game-feel library: the motors (`PlatformerMotor`, `TopDownMotor`, `IsoMotor` and the 3D `CharacterMotor`) with their player roles, plus `patroller`, `chaser`, `npc` and the 3D `enemy` role (whose `Patrol` and `Chaser` walk around the level on a navigation grid), combat (`Health`, `MeleeAttack`, ranged attacks with `Shooter` and `Projectile`), `Interactable` with `Dialogue` conversations, `SceneTransition`, `Checkpoint`, click-to-move with grid pathfinding (`ClickToMove`), pickups that count and heal (`Collectible`), doors and keys (`Door`), `Hazard`, `Respawnable`, `Lifetime`, `Spawner` and particle cues |
| `@waica/archetype-platformer` | Opinionated platformer setup — playable from minute zero: default scene, prefabs, controls, HUD and stock art. The placeholder hero is Waica herself (pixel art, script-generated) |
| `@waica/archetype-topdown` | Opinionated Zelda-like overhead setup: 8-direction movement, y-sorted depth, NPC dialogue via `interact`, a village demo scene with a key and a locked garden gate, and CC0 stock art (Kenney) |
| `@waica/archetype-isometric` | Logical-grid isometric action adventure: screen-relative 8-direction movement and click-to-move, melee combat, a villager to talk to, runtime animation mirroring, Tilemap ground, a lit dungeon and a CC0 demo kit |
| [`@waica/archetype-third-person`](./packages/archetype-third-person/README.md) | 3D third-person adventure: an orbit camera behind the Knight, camera-relative movement, run, roll and melee combat against skeletons, checkpoints and a CC0 KayKit dungeon courtyard demo |
| `@waica/editor` | The app: create/open projects (owns the new-project template), viewport with drag & drop (a 3D scene through the editor's own orbit camera and transform gizmos), inspector, state machine & animation editors, controls/stats views, play-in-editor, Monaco, the Export dialog (web or desktop) |
| [`@waica/mcp`](./packages/mcp/README.md) | Stdio MCP server for agents: project creation, introspection, validation, scaffolds, desktop configuration, and browser-backed Run Sessions with deterministic control, Runtime Snapshots and screenshots. Not published on its own — it ships inside `@waica/cli` |
| [`@waica/cli`](./packages/cli/README.md) | One-command launcher: `npx @waica/cli` serves the pre-built editor and opens your browser, `waica mcp` serves the MCP server, `waica export web` builds a Project for itch.io or any static host, `waica export desktop` packages it as a desktop app. The package is scoped; the binary it installs is plain `waica` |

The engine, behaviors and archetype libraries are published to npm together with `@waica/cli`, always on the same version — that is what a generated project installs. `@waica/editor` and `@waica/mcp` are not published on their own; they ship inside the CLI.

## Agentic development

```bash
claude mcp add waica -- npx -y @waica/cli mcp
```

See [`packages/mcp/README.md`](./packages/mcp/README.md) for all 16 tools, the absolute `project_path` contract, runtime trust boundary, system Chrome prerequisite, deterministic pause/step semantics, cleanup guarantees, editor-coexistence guidance, and how to run a generated Project against the workspace.
