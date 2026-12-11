// The arguments both export targets read alike (issue #306): the one project
// directory and a flag's value, with the same messages on either target.
import { describe, expect, it } from 'vitest'
import { parseExportArgs } from '../export-desktop/args.js'
import { parseWebExportArgs } from '../export-web/args.js'
import { readProjectDir, takeFlagValue } from './project-args.js'

describe('readProjectDir and takeFlagValue', () => {
  it('take the directory and the value after a flag', () => {
    const args = { dir: '.' }
    readProjectDir(args, 'my-game', false)
    const rest = ['out', 'next']
    expect([args.dir, takeFlagValue(rest, '--out', 'a directory'), rest]).toEqual(['my-game', 'out', ['next']])
  })

  it.each([
    ['desktop', parseExportArgs],
    ['web', parseWebExportArgs],
  ])('say the same thing on the %s target', (_target, parse) => {
    expect(() => parse(['--bogus'])).toThrow('unknown option "--bogus" — try waica --help')
    expect(() => parse(['a', 'b'])).toThrow('unexpected argument "b" — the export takes one project directory')
    expect(() => parse(['--out'])).toThrow('--out expects a directory')
    expect(() => parse(['--out', '--no-install'])).toThrow('--out expects a directory')
  })
})
