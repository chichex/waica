# Archetype packages: writing your own

An archetype is a genre and camera choice packaged as an npm package: its scenes, prefabs, art, controls, roles and components. waica ships four (`@waica/archetype-platformer`, `-topdown`, `-isometric`, `-third-person`). Anyone can publish another, and it works in the editor, with the MCP and in the game without a change to waica. The decisions behind this are in [ADR 0051](./adr/0051-a-project-names-a-third-party-archetype-package-and-both-tools-load-it-from-its-install.md).

Start from the template in [`templates/archetype`](../templates/archetype/): `waica-archetype-arena`, a single-screen arena where a player walks around and picks up gems that bob in place. It is plain JavaScript, so it needs no build step, and it is the fixture waica's own tests load.

## Trust: a third-party archetype is code

An archetype package runs code. In the editor it runs inside the page, with what the editor can reach: the open Project's files. In the game it runs as the game. The MCP imports its manifest to validate and describe the Project. Before the editor runs a package's code the first time for a Project, it says so and asks:

> This project's archetype comes from the package waica-archetype-arena 1.0.0, which waica does not ship. Its code runs inside the editor, with the editor's access to this project's files, and inside the game. waica did not review it. Open the project only if you trust where the package came from.

A yes is remembered in that browser for that Project, package and version; a new version asks again. A no leaves the code unrun and the Project unopened.

**waica never downloads an archetype.** You install it with your package manager; the editor reads only the Project's own `node_modules`, and the MCP never installs anything.

## Using one in a Project

1. Make a folder and install the package in it: `mkdir my-game && cd my-game && npm init -y && npm install waica-archetype-arena`.
2. Ask your agent to run the MCP's `create_project` with `archetype_package: "waica-archetype-arena"` on that folder. It writes the Project around the install: the folder may hold only `package.json`, `node_modules`, lockfiles, `.npmrc` and `.git`.
3. `npm install`, then `npm run dev` to play it, or `npx @waica/cli .` to edit it.

The Project's `src/game.json` names the archetype and its package:

```json
{ "archetype": "arena", "archetypePackage": "waica-archetype-arena" }
```

and its `package.json` must declare the package (`validate_project` reports `archetype-package-undeclared` otherwise, since a fresh install would drop it). The editor's new-project picker lists only the shipped archetypes.

## What a package is

Plain ES modules (`"type": "module"`), with two exports:

```json
"exports": {
  ".": { "types": "./index.d.ts", "default": "./index.js" },
  "./manifest": { "types": "./manifest.d.ts", "default": "./manifest.js" }
},
"peerDependencies": { "@waica/engine": ">=0.32.0", "@waica/behaviors": ">=0.32.0" }
```

- **`./manifest`** exports `ARCHETYPE`, the [Archetype Manifest](#the-manifest), free of asset imports: the editor runs it in the browser and the MCP in Node. Name one file: a `./` path, or the `import` condition, else the `default` one. The engine's `archetypeManifestEntry` picks it for both tools, so the editor and the MCP load the same file; a `browser`, `node` or `require` condition is not read.
- **`.`** exports the same `ARCHETYPE` with `artUrls`, each art file's URL, for the game: `new URL('./assets/hero.png', import.meta.url).href` turns into a served file in the Project's Vite build.
- **`@waica/engine` and `@waica/behaviors` are peer dependencies**, so the Project holds one engine. A second copy would register a second set of component classes the editor does not run.
- **Art sits under `assets/<file>`**, and the manifest names each file there.

### What the manifest's modules may import

The editor loads the `./manifest` module graph itself, as browser modules, so it can only provide what it has. A module there may import:

- its own files, by relative path (`import { Bobber } from './bobber.js'`);
- `@waica/engine`, `@waica/behaviors`, `three`, `three/webgpu` and `three/tsl`, which the editor points at its own instances.

Anything else (`lodash`, another package) fails the load with a message naming the file and the import: bundle such a dependency into your own files. Write each `import` and `export … from` statement starting its own line, with its module string after `from` on that line, as any formatter does: the editor finds imports line by line, so minified code cannot be loaded. Static import cycles are not supported. An `import()` of a file the package lacks, or of one that imports it back (a JSDoc type such as `{import('./types.js').Options}`), is left alone.

## The manifest

`ARCHETYPE` is format 1 of the Archetype Manifest. The engine's `archetypeManifestProblems(ARCHETYPE)` returns every rule it breaks, so a test of your package can hold it to them:

```js
import { archetypeManifestProblems } from '@waica/engine'
import { ARCHETYPE } from 'waica-archetype-arena/manifest'

console.assert(archetypeManifestProblems(ARCHETYPE).length === 0, archetypeManifestProblems(ARCHETYPE).join('\n'))
```

| Field | What it holds |
|---|---|
| `waicaArchetype` | `1`, the format. |
| `id` | Lowercase kebab-case (`arena`), not one of the shipped ids. It is what `src/game.json`'s `archetype` names. |
| `label` | What the editor shows. |
| `space` | `'2d'` or `'3d'`. Every scene must draw in it (`render.space`, 2D when absent). |
| `scene`, `blankScene`, `extraScenes` | The demo scene, the empty one, and more demo scenes by name (a plain file name: `cave` becomes `src/scenes/cave.scene.json`). Their entities spawn only the manifest's own prefabs. |
| `prefabs` | Prefab files by path without the suffix (`characters/player`, never climbing out with `..`), each `waicaPrefab: 1` with a type `character`, `object` or `tile`. `create_project` writes them into the Project. |
| `art` | One row per file: `file` under `assets/`, the `uri` prefabs name it by, and its `kind` (`image`, `sound` or `model`); no file or uri twice. `create_project` copies them into `src/art/`. |
| `registry` | `components` (component classes, each under its own `componentName`, your own included), `resolveAsset(uri)` and the `ui` pieces by plain file name (`hud` becomes `src/ui/hud.html`). |
| `palette` | One entry per thing the editor's palette offers: `label`, `icon`, `category` and `make()`. |
| `bindings`, `actionLabels` | The default controls: action to keys and gamepad sources, and each action's label. |
| `entityIcons` | Icons for the scene tree, by component name. |
| `bundle` | `roles`: the character roles your prefabs name, each with a description. |
| `animation` | Optional: the directional animation contract (directions, mirrored fallbacks, required clips), checked facing by facing ([ADR 0047](./adr/0047-a-character-meets-its-animation-contract-facing-by-facing.md)). |
| `music` | Optional: the uri of one of its sound art rows, played by the demo. |

A package that breaks a rule is refused with one error naming every problem: `invalid-archetype` in the MCP, the same text when the editor opens the Project.

## Components of your own

A component is a class extending `Component` from `@waica/engine`, as a Project's own `src/components/*.ts` are: `static componentName`, `static params` for the Inspector, `static space` when it only works in one space, and `static transient` for runtime state the scene must not save. List it in `registry.components`; the editor shows it in the Inspector and runs it in Play, and the game runs it every Simulation Step. The template's `Bobber` is one.

## Writing it in TypeScript

The template is JavaScript checked by `// @ts-check` against `.d.ts` files, so it needs no build. A package written in TypeScript compiles to ES modules (`tsc` with `"module": "NodeNext"` or a bundler in library mode, `@waica/*` and `three` kept external) and exports the compiled `.js` files, with their `.d.ts` under `types`.

## Checking a package before you publish

- `archetypeManifestProblems` on `./manifest` returns nothing.
- In a scratch folder: `npm install <your package tarball>`, `create_project` with `archetype_package`, `validate_project` reports no error, and `npm run dev` plays the demo.
- `npx @waica/cli .` in that folder opens it in the editor after the trust question.
