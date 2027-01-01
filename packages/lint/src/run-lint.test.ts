// Runs .omi/lint-changed.sh, with the real ESLint and config, in a temporary
// git repository holding a copy of this package and a small one to lint.
import { execFile, execFileSync } from 'node:child_process'
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { formatBaseline, parseBaseline } from './ratchet.ts'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const BASELINE = 'packages/lint/lint-baseline.json'
const RUN_LINT = 'packages/lint/src/run-lint.ts'
const UNTOUCHED = 'packages/probe/src/untouched.ts'
const CHANGED = 'packages/probe/src/changed.ts'
const WARNED = 'packages/probe/src/warned.ts'

// Every run type-checks in a new Node process: seconds alone, far more under the
// whole suite's load.
const SLOW = { timeout: 120_000 }
const RUN_TIMEOUT = 90_000

const BAD = 'export const bad: any = 1\n'
const fourParams = (name: string) =>
  `export function ${name}(a: number, b: number, c: number, d: number): number {\n  return a + b + c + d\n}\n`

const repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'waica-lint-changed-')))
const inRepo = (file: string) => path.join(repo, file)
// A git hook exports GIT_DIR and friends, which beat `cwd`: without this, the
// commits, resets and cleans below would hit the real repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')))

function git(...args: string[]): string {
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false']
  return execFileSync('git', [...identity, ...args], { cwd: repo, env, encoding: 'utf8', stdio: 'pipe' })
}

function write(file: string, text: string): void {
  mkdirSync(path.dirname(inRepo(file)), { recursive: true })
  writeFileSync(inRepo(file), text)
}

const append = (file: string) => appendFileSync(inRepo(file), '\n')

interface Run {
  readonly passed: boolean
  readonly output: string
}

function run(command: string, args: readonly string[]): Promise<Run> {
  return new Promise((resolve) => {
    execFile(command, args, { cwd: repo, env, encoding: 'utf8', timeout: RUN_TIMEOUT }, (error, stdout, stderr) => {
      resolve({ passed: error === null, output: stdout + stderr })
    })
  })
}

const gate = () => run('bash', ['.omi/lint-changed.sh'])

/** This package without its tests, which import a vitest the copy cannot resolve. */
function copyLintPackage(): void {
  cpSync(path.join(ROOT, 'packages/lint'), inRepo('packages/lint'), {
    recursive: true,
    filter: (source) => path.basename(source) !== 'node_modules' && !source.endsWith('.test.ts'),
  })
  symlinkSync(path.join(ROOT, 'packages/lint/node_modules'), inRepo('packages/lint/node_modules'), 'junction')
  for (const file of ['.omi/lint-changed.sh', 'tsconfig.base.json', 'tsconfig.node.json']) {
    mkdirSync(path.dirname(inRepo(file)), { recursive: true })
    cpSync(path.join(ROOT, file), inRepo(file))
  }
}

// The full lint fails on a pattern that matches no file, so each one gets a file.
function writeProbePackages(): void {
  const tsconfig = '{ "extends": "../../tsconfig.base.json", "compilerOptions": { "types": [] }, "include": ["src", "indoor-room/src"] }\n'
  for (const dir of ['packages/probe', 'packages/bench', 'examples/probe']) write(`${dir}/tsconfig.json`, tsconfig)
  for (const file of ['packages/bench/indoor-room/src/scene.ts', 'examples/probe/src/main.ts', 'scripts/probe.mjs']) {
    write(file, 'export const probe = 1\n')
  }
  write(UNTOUCHED, BAD)
  write(CHANGED, 'export const changed = 1\n')
  write(WARNED, fourParams('warned'))
  const baseline = parseBaseline(readFileSync(inRepo(BASELINE), 'utf8'))
  write(BASELINE, formatBaseline({ ...baseline, [WARNED]: { 'max-params': 1 } }))
}

let base = ''

beforeAll(() => {
  git('init', '-q', '-b', 'main')
  // No trailing slash: the linked node_modules is not a directory to git.
  write('.gitignore', 'node_modules\n')
  copyLintPackage()
  writeProbePackages()
  git('add', '-A')
  git('commit', '-qm', 'base')
  base = git('rev-parse', 'HEAD').trim()
}, SLOW.timeout)

beforeEach(() => {
  git('reset', '-q', '--hard', base)
  git('clean', '-qfd')
  git('update-ref', 'refs/remotes/origin/main', base)
})

afterAll(() => rmSync(repo, { recursive: true, force: true }))

const ERRORS = [
  { state: 'committed on the branch', file: CHANGED, commit: true },
  { state: 'not committed', file: CHANGED, commit: false },
  { state: 'in a new file', file: 'packages/probe/src/added.ts', commit: false },
]

it.each(ERRORS)('reports an error $state, and only in the changed file', SLOW, async ({ file, commit }) => {
  write(file, BAD)
  if (commit) git('commit', '-qam', 'change')
  const { passed, output } = await gate()
  expect(passed).toBe(false)
  expect(output).toContain(path.basename(file))
  expect(output).not.toContain('untouched.ts')
})

it('passes a changed file with as many warnings as the baseline allows', SLOW, async () => {
  append(WARNED)
  const { passed, output } = await gate()
  expect(output).toContain('lint: 1 files, 0 error(s), 1 warning(s)')
  expect(passed).toBe(true)
})

it('fails a changed file with one warning more than the baseline allows', SLOW, async () => {
  appendFileSync(inRepo(WARNED), fourParams('more'))
  const { passed, output } = await gate()
  expect(output).toContain(`${WARNED}: max-params has 2 warning(s), baseline allows 1`)
  expect(passed).toBe(false)
})

const WIDE_CHANGES = [
  { what: 'the lint config', change: () => append('packages/lint/eslint.config.mjs') },
  { what: 'the baseline', change: () => append(BASELINE) },
  { what: 'the root package.json', change: () => write('package.json', '{}\n') },
  { what: "a package's package.json", change: () => write('packages/probe/package.json', '{}\n') },
  { what: 'the lockfile', change: () => write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n") },
  { what: 'the workspace file', change: () => write('pnpm-workspace.yaml', 'packages: []\n') },
  { what: 'a root tsconfig', change: () => append('tsconfig.base.json') },
  { what: "a package's tsconfig", change: () => append('packages/probe/tsconfig.json') },
  {
    what: 'a file moved out of packages/lint',
    change: () => {
      mkdirSync(inRepo('docs'))
      git('mv', 'packages/lint/README.md', 'docs/lint.md')
    },
  },
]

it.each(WIDE_CHANGES)('runs the full lint after a change to $what', SLOW, async ({ change }) => {
  change()
  const { passed, output } = await gate()
  expect(output).toContain('running the full lint')
  expect(output).toContain('untouched.ts')
  expect(passed).toBe(false)
})

it('skips a deleted file and lints a renamed one at its new path', SLOW, async () => {
  git('rm', '-q', WARNED)
  git('mv', CHANGED, 'packages/probe/src/renamed.ts')
  appendFileSync(inRepo('packages/probe/src/renamed.ts'), BAD)
  const { passed, output } = await gate()
  expect(output).toContain('renamed.ts')
  expect(output).toContain('lint: 1 files, 1 error(s)')
  expect(passed).toBe(false)
})

const NOTHING = [
  { what: 'no change', change: () => undefined },
  { what: 'only a deleted file', change: () => rmSync(inRepo(CHANGED)) },
  {
    what: 'only a .md and a .d.ts',
    change: () => {
      write('notes.md', 'notes\n')
      write('packages/probe/src/types.d.ts', 'declare const untyped: any\n')
    },
  },
]

it.each(NOTHING)('passes and says there is nothing to lint with $what', SLOW, async ({ change }) => {
  change()
  const { passed, output } = await gate()
  expect(output).toBe('lint: nothing to lint\n')
  expect(passed).toBe(true)
})

it('fails and names origin/main when that ref is missing', SLOW, async () => {
  git('update-ref', '-d', 'refs/remotes/origin/main')
  const { passed, output } = await gate()
  expect(output).toContain('cannot compare with origin/main')
  expect(passed).toBe(false)
})

it('refuses to rewrite the baseline from a list of files', SLOW, async () => {
  const before = readFileSync(inRepo(BASELINE), 'utf8')
  const { passed, output } = await run(process.execPath, [RUN_LINT, '--files', WARNED, '--update-baseline'])
  expect(output).toContain('--update-baseline counts every file')
  expect(passed).toBe(false)
  expect(readFileSync(inRepo(BASELINE), 'utf8')).toBe(before)
})

it('still rewrites the baseline with the documented `-- --update-baseline`', SLOW, async () => {
  write(BASELINE, '{}\n')
  await run(process.execPath, [RUN_LINT, '--', '--update-baseline'])
  expect(parseBaseline(readFileSync(inRepo(BASELINE), 'utf8'))).toEqual({ [WARNED]: { 'max-params': 1 } })
})
