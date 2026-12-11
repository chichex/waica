# Art subfolders are bundled by the Project's own glob, and the tools read that glob

The editor keeps the folders of a dropped directory under `src/art/`, but a Project's `main.ts` globbed `./art/*`, which never crosses a `/`: the editor offered art that the built game could not load (issue #322). A new Project's `main.ts`, and each example's, now globs `./art/**/*`, so `src/art/enemies/slime.png` is bundled and its uri is that path. Dot files, dot folders and `node_modules` stay out, as Vite's glob leaves them.

A Project made before this keeps its one-level glob, which is its own code. So the tools do not assume: `@waica/engine` reads `src/main.ts` (`globsArtSubfolders`), and both the editor's pickers and `validate_project` follow it. Without a recursive glob, nested art is listed in the Art panel but offered to no texture, sound or model; a reference to it is `missing-texture`, `missing-sound` or `missing-model`, with the glob to change in the message; and the Art panel offers **Include subfolders**, which rewrites the template's one line and nothing else.

## Considered Options

Flattening imports and hiding nested art in every picker was rejected. A 2D game's art arrives in folders (a pack's `Sprites/`, `Tiles/`, `Sounds/`), flattening loses them and collides same-named files (`player/idle.png` and `slime/idle.png`), and a Project that already holds nested art, copied by hand or dropped into the editor, would still have to move files and rewrite references.

Rewriting `main.ts` without asking, on load or on import, was rejected: it is the author's code. Offering nested art regardless and letting the validator report it was rejected: that is the bug. Resolving art without the glob, from the engine or a Vite plugin, was rejected because it changes how every Project builds to move one line.

## Consequences

Everything under `src/art/` ships, source files kept in a subfolder included, as files directly in it already did. The tools recognize a recursive glob by its text (a string starting `./art/**` or `/src/art/**`, comment lines skipped) and only in `src/main.ts`: a Project that bundles its art some other way is treated as one level deep. A recursive glob narrowed by extension (`./art/**/*.png`) counts as reaching every subfolder.
