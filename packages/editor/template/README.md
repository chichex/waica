# My game 🐕

Made with [Waica](https://github.com/chichex/waica), the archetype-driven web game engine.

## Run

```bash
npm install
npm run dev
```

- Controls live in `src/controls.json`, which the editor's controls view edits: each action lists the keys, mouse buttons and gamepad controls bound to it.
- Parameter overrides live in `public/waica.params.json` — tweak them there to beat the component defaults.
- Characters are prefab files in `src/characters/`, and art lives in `src/art/`. To swap a character's art, keep the clip names its states play.

## Export for the web

```bash
npm run build
```

The `dist/` folder is ready to upload to itch.io or any static hosting.

## Export for the desktop

```bash
npx @waica/cli export desktop .
```

Packages the game as an unsigned app for Linux, Windows and macOS, one folder and one `.zip` each, in `export/`. Signing and store upload (Steam, itch.io, Epic): [the desktop export guide](https://github.com/chichex/waica/blob/main/docs/desktop-export.md).
