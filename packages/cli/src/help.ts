import { DEFAULT_PORT } from './server.js'

/** The signing and store-upload guide the export points at. */
export const DESKTOP_GUIDE = 'https://github.com/chichex/waica/blob/main/docs/desktop-export.md'

/** The itch.io and static-hosting guide `waica export web` points at. */
export const WEB_GUIDE = 'https://github.com/chichex/waica/blob/main/docs/web-export.md'

/** What `waica --help` prints. */
export const HELP = `waica — the waica editor, one command away

Usage: waica [folder] [options]
       waica mcp
       waica export web [dir] [--out <dir>] [--no-install]
       waica export desktop [dir] [export options]

With a folder, the editor opens it in any browser, Safari and Firefox
included: this process reads and writes that folder's files for it, and
only for pages it serves on localhost. Without one, Chrome and Edge pick
folders themselves; other browsers get the in-memory demo.

Commands:
  mcp             serve the waica MCP server on stdio, for agent hosts:
                  claude mcp add waica -- npx -y @waica/cli mcp
  export web      build the project in [dir] (default .) for the web, with
                  relative URLs: a folder and a .zip with index.html at its
                  root, ready for itch.io or any static host. A project
                  without node_modules is installed first. Upload guide:
                  ${WEB_GUIDE}
  export desktop  package the project in [dir] (default .) as a desktop app,
                  one folder and one .zip per platform, unsigned. A project
                  without node_modules is installed first (npm, pnpm or yarn,
                  by its lockfile). Signing and store upload:
                  ${DESKTOP_GUIDE}

Export options (--out and --no-install also apply to export web):
  --platform <list>    linux,win32,darwin (default: all three)
  --out <dir>          output directory (default <dir>/export)
  --name <name>        app name (default: the project's package.json name)
  --icon <png>         app icon (default src/art/icon.png, else waica's)
  --steam-app-id <n>   Steam app id (default: game.json desktop.steam.appId)
  --no-steam           leave Steam out, even when game.json declares it
  --no-install         fail instead of installing a missing node_modules

Options:
  --port <n>   preferred port (default ${DEFAULT_PORT}; the next free one is used if taken)
  --no-open    do not open the browser
  --version    print the version
  --help       show this help`
