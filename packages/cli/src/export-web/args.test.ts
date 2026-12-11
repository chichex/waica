import { describe, expect, it, vi } from 'vitest'
import { runExportCommand } from '../export/command.js'
import { HELP } from '../help.js'
import { parseWebExportArgs } from './args.js'

describe('waica export web: arguments (issue #306)', () => {
  it('defaults to the current directory, its export/ folder and installing what is missing', () => {
    expect(parseWebExportArgs([])).toEqual({ dir: '.', out: null, install: true, help: false })
  })

  it('takes the project directory, --out, --no-install and --help', () => {
    expect(parseWebExportArgs(['games/hero', '--out', 'builds', '--no-install', '--help'])).toEqual({
      dir: 'games/hero',
      out: 'builds',
      install: false,
      help: true,
    })
  })

  it.each([
    [['--out'], '--out expects a directory'],
    [['--out', '--no-install'], '--out expects a directory'],
    [['--platform', 'linux'], 'unknown option "--platform" — try waica --help'],
    [['games/hero', 'games/other'], 'unexpected argument "games/other" — the export takes one project directory'],
  ])('refuses %j with one line', (argv, message) => {
    expect(() => parseWebExportArgs(argv)).toThrow(message)
  })

  it('is listed by waica --help, with its guide', () => {
    expect(HELP).toMatch(/waica export web \[dir\] \[--out <dir>\] \[--no-install\]/)
    expect(HELP).toContain('docs/web-export.md')
  })

  it('prints the help for `waica export web --help`', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await runExportCommand(['web', '--help'])
    expect(log).toHaveBeenCalledWith(HELP)
    log.mockRestore()
  })
})
