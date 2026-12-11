#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { Server } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import readline from 'node:readline/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  type CliArgs,
  compareVersions,
  createEditorServer,
  EDITOR_HOST,
  fetchLatestVersion,
  listenOnFreePort,
  listenWithRetry,
  parseArgs,
  probeWaica,
  selfUpdateInstall,
} from './server.js'
import { HELP } from './help.js'
import { ProjectFolder } from './project-folder.js'
import { runCli } from './run-cli.js'

const here = path.dirname(fileURLToPath(import.meta.url))

interface Pkg {
  name: string
  version: string
}

async function readPkg(): Promise<Pkg> {
  const raw = await readFile(path.join(here, '..', 'package.json'), 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed === 'object' && parsed !== null && 'name' in parsed && 'version' in parsed) {
    const { name, version } = parsed
    if (typeof name === 'string' && typeof version === 'string') return { name, version }
  }
  throw new Error('its package.json has no name and version — this install looks broken, try reinstalling')
}

const interactive = process.stdin.isTTY === true && process.stdout.isTTY === true
// npx runs the binary out of its cache dir; `npm i -g` cannot update that.
const runByNpx = (process.argv[1] ?? '').includes(`${path.sep}_npx${path.sep}`)

async function confirm(question: string): Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    return /^y(es)?$/i.test((await rl.question(question)).trim())
  } finally {
    rl.close()
  }
}

function openBrowser(url: string): void {
  const [command, args]: [string, string[]] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]]
  const child = spawn(command, args, { stdio: 'ignore', detached: true })
  child.on('error', () => {})
  child.unref()
}

/**
 * The registry's `latest` when it is a valid version newer than this one;
 * null when offline, current, or when the registry answered something that
 * is not a plain semantic version (reported, never installed).
 */
async function newerRegistryVersion(pkg: Pkg): Promise<string | null> {
  const url = `https://registry.npmjs.org/${pkg.name.replace('/', '%2f')}/latest`
  const registry = await fetchLatestVersion(url, 1500)
  if (registry.status === 'rejected') {
    console.error(`waica: skipping the update check: ${registry.reason}`)
    return null
  }
  if (registry.status === 'unavailable') return null
  return compareVersions(registry.version, pkg.version) > 0 ? registry.version : null
}

/**
 * Checks the registry for a newer version; in an interactive global install it
 * offers to update in place and re-executes itself. Silent when offline.
 */
async function maybeSelfUpdate(pkg: Pkg): Promise<void> {
  const latest = await newerRegistryVersion(pkg)
  if (latest === null) return

  console.log(`  update available: ${pkg.version} → ${latest}`)
  const canSelfUpdate = interactive && !runByNpx && process.env['WAICA_UPDATED'] !== '1'
  if (!canSelfUpdate) {
    console.log(`  run: ${runByNpx ? `npx ${pkg.name}@latest` : `npm install -g ${pkg.name}@latest`}`)
    return
  }
  if (!(await confirm('  update now? [y/N] '))) return

  const { command, args, options } = selfUpdateInstall(pkg.name, latest, process.platform)
  const install = spawnSync(command, args, options)
  if (install.status !== 0) {
    console.error('waica: update failed — continuing with the current version')
    return
  }
  console.log('  ✔ updated — restarting…')
  const child = spawn(process.execPath, [process.argv[1] ?? '', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, WAICA_UPDATED: '1' },
  })
  process.exit(await new Promise<number>((resolve) => child.on('exit', (code) => resolve(code ?? 0))))
}

/**
 * Binds the preferred port. If another waica holds it, offers to stop that
 * instance and take its place; declining (or no TTY) reuses the running one,
 * unless this one serves a project folder, which the running one cannot:
 * then it walks forward to a free port. A port held by anything else falls
 * back to walking forward, as before.
 */
async function startServer(
  server: Server,
  args: CliArgs,
  servesFolder: boolean,
): Promise<{ port: number } | null> {
  try {
    await listenWithRetry(server, args.port, EDITOR_HOST, 1, 0)
    return { port: args.port }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error
  }

  const running = await probeWaica(EDITOR_HOST, args.port, 1000)
  if (running === null) {
    const port = await listenOnFreePort(server, args.port + 1, EDITOR_HOST)
    return { port }
  }

  const url = `http://localhost:${args.port}`
  console.log(`  waica editor v${running.version} is already running at ${url} (pid ${running.pid})`)
  if (interactive && (await confirm('  stop it and take its place? [y/N] '))) {
    try {
      process.kill(running.pid)
    } catch {
      console.error(`waica: could not signal pid ${running.pid} — is it yours?`)
    }
    await listenWithRetry(server, args.port, EDITOR_HOST, 30, 100)
    return { port: args.port }
  }
  if (servesFolder) {
    console.log('  it cannot serve this folder: starting another editor on the next free port')
    return { port: await listenOnFreePort(server, args.port + 1, EDITOR_HOST) }
  }
  console.log('  using the already-running editor')
  if (args.open) openBrowser(url)
  return null
}

/**
 * Serves the bundled MCP server. stdout is the protocol channel once the
 * transport connects, so this path runs before the banner and the update check
 * and keeps every message it emits on stderr.
 */
async function runMcpServer(extra: string[]): Promise<void> {
  if (extra.length > 0) {
    console.error(`waica mcp: unexpected argument "${extra[0]}" — the server takes no options`)
    process.exit(1)
  }
  const entry = path.join(here, 'mcp', 'stdio.js')
  if (!existsSync(entry)) {
    console.error('waica: bundled MCP server is missing — this install looks broken, try reinstalling')
    process.exit(1)
  }
  const { startStdioServer } = (await import(pathToFileURL(entry).href)) as {
    startStdioServer: () => Promise<void>
  }
  try {
    await startStdioServer()
  } catch (error) {
    console.error(`waica mcp: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

/** `waica mcp` and `waica export …`: the commands that never start the editor. Returns whether one ran. */
async function runCommand(argv: string[]): Promise<boolean> {
  if (argv[0] === 'mcp') {
    await runMcpServer(argv.slice(1))
    return true
  }
  if (argv[0] === 'export') {
    // Loaded on demand: the packager and the icon converter stay out of the editor's startup.
    const { runExportCommand } = await import('./export/command.js')
    await runExportCommand(argv.slice(1))
    return true
  }
  return false
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  if (await runCommand(argv)) return

  let args
  try {
    args = parseArgs(argv)
  } catch (error) {
    console.error(`waica: ${(error as Error).message}`)
    process.exit(1)
  }

  const pkg = await readPkg()
  if (args.help) {
    console.log(HELP)
    return
  }
  if (args.version) {
    console.log(pkg.version)
    return
  }

  const editorRoot = path.join(here, 'editor')
  if (!existsSync(path.join(editorRoot, 'index.html'))) {
    console.error('waica: bundled editor is missing — this install looks broken, try reinstalling')
    process.exit(1)
  }

  // Checked before the update prompt: a mistyped folder fails at once.
  const project = args.project === null ? null : await ProjectFolder.open(args.project)

  console.log()
  await maybeSelfUpdate(pkg)

  const server = createEditorServer(editorRoot, pkg.version, project)
  const started = await startServer(server, args, project !== null)
  if (started === null) return

  const url = `http://localhost:${started.port}`
  console.log(`  waica editor v${pkg.version}`)
  console.log(`  ➜ ${url}`)
  if (project !== null) console.log(`  ➜ project folder: ${project.root} (read and written by this process)`)
  console.log()
  if (args.open) openBrowser(url)
}

// runCli reports its own failures. Not awaited on purpose: a top-level await on
// a prompt that never settles (Ctrl+D) would exit 13 instead of 0.
runCli(main).catch(() => {
  process.exitCode = 1
})
