# waica-archetype-arena

The template for a waica archetype package that waica does not ship: a single-screen arena where a player walks around and picks up gems that bob in place. Copy this folder, rename the package and the `id`, and make it your genre.

How to write one, what the manifest must hold and what its modules may import: [docs/archetype-packages.md](../../docs/archetype-packages.md). Why it works this way: [ADR 0051](../../docs/adr/0051-a-project-names-a-third-party-archetype-package-and-both-tools-load-it-from-its-install.md).

| File | What it is |
|---|---|
| `package.json` | Plain ES modules; `.` and `./manifest` exports under the `default` condition; `@waica/engine` and `@waica/behaviors` as peer dependencies. |
| `manifest.js` | `ARCHETYPE`, format 1, free of asset imports: the editor runs it in the browser and the MCP in Node. |
| `index.js` | The same `ARCHETYPE` with each art file's URL, for the game. |
| `bobber.js` | `Bobber`, the archetype's own component. |
| `assets/` | The art the manifest names by file. |
| `*.d.ts` | Types for the two exports; the `.js` files are checked against them with `// @ts-check`. |

This folder sits outside the waica workspace and is never published. waica's tests load it as the third-party fixture: the archetype conformance suite, the editor's package loader, the MCP's `create_project`, `validate_project`, `describe_archetype` and scaffolds, and the `editor` group of `pnpm test:e2e`, which creates it, validates it, plays it in a Run Session and opens it in the editor.

Its code runs inside the editor and the game of any Project that uses it, so the editor asks before running it. waica never downloads it: a Project installs it with its own package manager.
