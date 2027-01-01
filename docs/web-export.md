# Web export: itch.io and static hosts

`waica export web` turns a Project into a static web build: a folder, and a `.zip` with `index.html` at its root, the shape itch.io takes for an HTML game. Every URL in the build is relative, so the same build runs from any folder of any host. This guide covers what a human does next: uploading to itch.io, or to any static host. The decisions behind the command are in [ADR 0039](./adr/0039-the-web-export-is-the-projects-own-build-with-relative-urls.md).

## The command and its flags

Run it from the Project folder, or copy it from the editor's **Export** button (the **Web** target):

```sh
npx @waica/cli export web .
```

A Project without `node_modules` is installed first, with the manager its lockfile names, as `waica export desktop` does ([the desktop guide](./desktop-export.md) has the details).

| Flag | Default | What it does |
|---|---|---|
| `[dir]` | `.` | The Project directory. It must hold `src/game.json`. |
| `--out <dir>` | `<project>/export/` | Where the folder and the zip go. The template's `.gitignore` already ignores `export/`. |
| `--no-install` | — | Does not install a missing `node_modules`: the export stops and names the install command to run. |

It writes `<name>-web/` and `<name>-web.zip`, where `<name>` is the `name` in the Project's `package.json`. Re-exporting replaces both, and only once the new build has succeeded.

The build is the Project's own `vite build`, the one `npm run build` runs, with one change: `--base ./`, so `index.html` loads `./assets/…` instead of `/assets/…`. `npm run build` still writes `dist/` with root URLs, for hosting at the root of a site.

The export prints a line starting with `!` for anything itch.io would refuse, and still writes the build, which other hosts take:

- more than 1,000 files, more than 500 MB in all, a file over 200 MB or a path longer than 240 characters (itch.io's limits for an HTML game's zip);
- a script or page that asks for a file of the build by a URL from the root of the site, such as `'/levels/1.json'` (see [Files in public/](#files-in-public) below);
- a game that loads `'/waica.params.json'` from the root of the site. A Project made before `waica export web` existed does. On itch.io that request fails and the game starts without its parameter overrides. In `src/main.ts`, replace `await game.loadParams('/waica.params.json')` with ``await game.loadParams(`${import.meta.env.BASE_URL}waica.params.json`)``, as new Projects have it.

## Files in public/

Vite copies the Project's `public/` folder to the root of the build as it is, so `public/levels/1.json` becomes `levels/1.json` beside `index.html`. Ask for such a file from `import.meta.env.BASE_URL`, never from `/`:

```ts
const level = await fetch(`${import.meta.env.BASE_URL}levels/1.json`).then((response) => response.json())
```

`import.meta.env.BASE_URL` is `/` under the dev server, `npm run build` and the desktop export, and `./` in a web export, so the same line works everywhere. `fetch('/levels/1.json')` works under the dev server but fails on itch.io, which serves the game from a folder: the export warns of it when the URL is written whole in the code. It cannot see one the code puts together at run time, such as `` `/levels/${n}.json` ``. Art under `src/art/` needs none of this: Vite bundles it into `assets/` with relative URLs.

## Check it locally

A module script does not run from `file://`, so open the build through a server. The Project already has one:

```sh
npx vite preview --outDir export/<name>-web
```

## itch.io

1. On itch.io, create a project and set **Kind of project** to **HTML**.
2. Upload `export/<name>-web.zip` and tick **This file will be played in the browser**.
3. Under **Embed options**, pick the viewport. With **Embed in page**, set the width and height to a multiple of the game's `resolution` in `src/game.json` (640×360 in a new Project, so 1280×720 for example). The canvas fills whatever frame it gets, so **Click to launch in fullscreen** also works. **Fullscreen button** adds itch.io's own button under the frame.
4. Save, and open the project's page to play it.

To push from a terminal instead, use [butler](https://itch.io/docs/butler/pushing.html) with the folder:

```sh
butler push export/<name>-web you/your-game:html5
```

butler does not mark a channel as playable in the browser by its name: after the first push, set the page's kind to **HTML** and tick **This file will be played in the browser** for that upload on the project's edit page.

itch.io serves the game from a folder of its own HTML host, inside an iframe on the project's page. Two consequences:

- **Saves.** `game.saves` keeps each Save Slot in the browser's `localStorage`, under the Project's namespace (ADR 0037). Every HTML game on itch.io shares that host, which is why the namespace exists: keep it unique. A player who clears the site's data, or plays in a private window, loses the saves.
- **Input.** The frame takes the keyboard once the player clicks it, as any embedded game does. The game shows on-screen Touch Controls for the `Touch:` codes in `src/controls.json` (ADR 0045). In `'auto'` they appear with touch input and hide when the player uses the mouse, keyboard or gamepad. New projects bind them in platformer, top-down and isometric since 0.33.0, and in third person since 0.38.0. Third person uses the stick to move and a drag on the free area to turn the camera; see [how to enable it in an existing project](../packages/engine/README.md#migrating-to-0380-touch-controls-in-third-person). Tick **Mobile friendly** only for a game with touch controls, and set the orientation to landscape: the controls sit in the bottom corners.

## Any static host

Upload the contents of `export/<name>-web/` (or unzip `<name>-web.zip`) to any folder of a static host: GitHub Pages, Netlify, Cloudflare Pages, an S3 bucket or a folder of your own site. Because the URLs are relative, the folder does not need to be the site's root. The host needs no configuration: the build is plain files, with no server code and no rewrites.

## What the browser runs

The game draws through WebGPU where the browser offers it and WebGL2 otherwise (ADR 0025). `game.canQuit` and `game.achievements.available` are `false` on the web, and `game.setFullscreen()` uses the browser's Fullscreen API (ADR 0032). `pnpm test:e2e --group web-export` checks an exported platformer and an exported third-person demo in Chrome, from a folder of a local server inside a cross-origin iframe, as itch.io embeds it; other browsers are not checked by a script.

## Not covered

There is no upload from the CLI or the editor, no compression beyond what the host does, no loading screen while the first scene's assets arrive, and no offline mode (service worker or web manifest).
