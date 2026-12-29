# My game 🐕

Made with [Waica](https://github.com/chichex/waica), the archetype-driven web game engine.

## Run

```bash
npm install
npm run dev
```

- Controls live in `src/controls.json`, which the editor's controls view edits: each action lists the keys, mouse buttons, gamepad controls and on-screen touch controls bound to it. On a phone or a tablet the game shows a touch stick and buttons for the `Touch:` codes it binds; `src/ui/touch-controls.html` restyles them, and a button with a name of its own (`Touch:Order`) needs its `data-touch="Order"` there.
- Parameter overrides live in `public/waica.params.json` — tweak them there to beat the component defaults.
- Characters are prefab files in `src/characters/`, and art lives in `src/art/`. To swap a character's art, keep the clip names its states play.

## Export for the web

```bash
npx @waica/cli export web .
```

Builds the game with relative URLs into `export/<name>-web/` and `export/<name>-web.zip`, whose `index.html` sits at the root of the zip: upload the zip to itch.io as an HTML game, or the folder to any static host. Upload steps: [the web export guide](https://github.com/chichex/waica/blob/main/docs/web-export.md). `npm run build` still writes `dist/`, for hosting at the root of a site.

## Export for the desktop

```bash
npx @waica/cli export desktop .
```

Packages the game as an unsigned app for Linux, Windows and macOS, one folder and one `.zip` each, in `export/`. Signing and store upload (Steam, itch.io, Epic): [the desktop export guide](https://github.com/chichex/waica/blob/main/docs/desktop-export.md).
