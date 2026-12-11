/** `waica export web [dir] [flags]`, parsed; null means "take it from the project". */
export interface WebExportArgs {
  dir: string
  out: string | null
  /** False with --no-install: a Project without node_modules stops the export instead of being installed. */
  install: boolean
  help: boolean
}

function readPositional(args: WebExportArgs, value: string, seen: boolean): void {
  if (value.startsWith('-')) throw new Error(`unknown option "${value}" — try waica --help`)
  if (seen) throw new Error(`unexpected argument "${value}" — the export takes one project directory`)
  args.dir = value
}

/** Parses the arguments after `waica export web`; throws one line naming the bad value. */
export function parseWebExportArgs(argv: string[]): WebExportArgs {
  const args: WebExportArgs = { dir: '.', out: null, install: true, help: false }
  const rest = [...argv]
  let seenDir = false
  for (let token = rest.shift(); token !== undefined; token = rest.shift()) {
    if (token === '--no-install') args.install = false
    else if (token === '--help') args.help = true
    else if (token === '--out') {
      const value = rest.shift()
      if (value === undefined || value.startsWith('--')) throw new Error('--out expects a directory')
      args.out = value
    } else {
      readPositional(args, token, seenDir)
      seenDir = true
    }
  }
  return args
}
