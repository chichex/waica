import { readProjectDir, takeFlagValue } from '../export/project-args.js'

/** `waica export web [dir] [flags]`, parsed; null means "take it from the project". */
export interface WebExportArgs {
  dir: string
  out: string | null
  /** False with --no-install: a Project without node_modules stops the export instead of being installed. */
  install: boolean
  help: boolean
}

/** Parses the arguments after `waica export web`; throws one line naming the bad value. */
export function parseWebExportArgs(argv: string[]): WebExportArgs {
  const args: WebExportArgs = { dir: '.', out: null, install: true, help: false }
  const rest = [...argv]
  let seenDir = false
  for (let token = rest.shift(); token !== undefined; token = rest.shift()) {
    if (token === '--no-install') args.install = false
    else if (token === '--help') args.help = true
    else if (token === '--out') args.out = takeFlagValue(rest, token, 'a directory')
    else {
      readProjectDir(args, token, seenDir)
      seenDir = true
    }
  }
  return args
}
