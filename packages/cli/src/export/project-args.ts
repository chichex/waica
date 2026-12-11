/** What both export targets read alike: the one project directory, and a flag's string value. */

/** Takes `token` as the project directory; throws on an unknown option or a second directory. */
export function readProjectDir(args: { dir: string }, token: string, seen: boolean): void {
  if (token.startsWith('-')) throw new Error(`unknown option "${token}" — try waica --help`)
  if (seen) throw new Error(`unexpected argument "${token}" — the export takes one project directory`)
  args.dir = token
}

/** Takes the value after `flag` from `rest`; throws `<flag> expects <what>` when it is missing or is another flag. */
export function takeFlagValue(rest: string[], flag: string, expects: string): string {
  const value = rest.shift()
  if (value === undefined || value.startsWith('--')) throw new Error(`${flag} expects ${expects}`)
  return value
}
