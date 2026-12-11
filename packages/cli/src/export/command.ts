import { parseExportArgs } from '../export-desktop/args.js'
import { exportDesktop, type ExportDeps } from '../export-desktop/export.js'
import { parseWebExportArgs } from '../export-web/args.js'
import { exportWeb, type WebExportDeps } from '../export-web/export.js'
import { HELP } from '../help.js'

/** The boundaries each target runs against; a target left out uses its real ones. Tests pass fakes. */
export interface ExportCommandDeps {
  desktop?: ExportDeps
  web?: WebExportDeps
}

function oneLine(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function runTarget(target: 'desktop' | 'web', argv: string[], deps: ExportCommandDeps): Promise<void> {
  if (target === 'desktop') {
    const args = parseExportArgs(argv)
    if (args.help) console.log(HELP)
    else await exportDesktop(args, deps.desktop)
    return
  }
  const args = parseWebExportArgs(argv)
  if (args.help) console.log(HELP)
  else await exportWeb(args, deps.web)
}

/**
 * `waica export <target> …`, for the targets `desktop` and `web`. Every
 * failure is thrown as one line, which runCli prints as `waica: <message>`
 * with exit 1.
 */
export async function runExportCommand(argv: string[], deps: ExportCommandDeps = {}): Promise<void> {
  const [target, ...rest] = argv
  if (target === '--help') {
    console.log(HELP)
    return
  }
  if (target !== 'desktop' && target !== 'web') {
    throw new Error(`unknown export target "${target ?? ''}" — try waica export web or waica export desktop`)
  }
  try {
    await runTarget(target, rest, deps)
  } catch (error) {
    throw new Error(`export ${target}: ${oneLine(error)}`, { cause: error })
  }
}
