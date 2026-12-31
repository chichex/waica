import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SCRIPT = path.join(ROOT, 'scripts/ci-scope.mjs')

/** Runs `body` in a native Node process at the repository root and returns what it prints as JSON. */
function native(body: string): unknown {
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', body], { cwd: ROOT, encoding: 'utf8', timeout: 10_000 }))
}

const ALL = ['core', 'third-person', 'third-person-combat', 'third-person-respawn', 'shadows', 'editor', 'web-export']
const everything = { checks: true, docTests: [], dist: true, desktop: true, e2e: ALL }
const nothing = { checks: false, docTests: [], dist: false, desktop: false, e2e: [] }
const checks = { ...nothing, checks: true }
const editor = { ...checks, dist: true, e2e: ['editor'] }

/** A pull request's changed files, and the jobs they need. */
const CASES: ReadonlyArray<readonly [string, readonly string[], object]> = [
  ['a doc no test reads', ['DESIGN.md', 'docs/web-export.md', '.claude/skills/publish/SKILL.md'], nothing],
  ['a doc a test reads', ['CONTEXT.md'], { ...nothing, docTests: ['reads CONTEXT.md'] }],
  ['the engine README, which test:dist reads packed', ['packages/engine/README.md'], { ...nothing, dist: true }],
  ['a .md packed as an asset, which a test lists by folder', ['packages/archetype-third-person/assets/NOTICE.md'], everything],
  ['another workflow', ['.github/workflows/publish.yml'], nothing],
  ['a unit test', ['packages/engine/src/game.test.ts', 'packages/editor/src/editor/Viewport.test.tsx'], checks],
  ['the benchmark and the linter', ['packages/bench/src/run-bench.ts', 'packages/lint/lint-baseline.json'], checks],
  ['the editor', ['packages/editor/src/editor/Viewport.tsx'], editor],
  ['an example', ['examples/third-person/src/main.ts'], editor],
  ['a 2D archetype only the core group plays', ['packages/archetype-topdown/src/manifest.ts'], { ...editor, e2e: ['core', 'editor'] }],
  ['the desktop smoke', ['scripts/runtime-e2e-desktop.mjs', 'scripts/runtime-e2e-desktop-compressed.mjs'], { ...checks, desktop: true }],
  ['a browser e2e script', ['scripts/runtime-e2e-lighting.mjs'], { ...everything, desktop: false }],
  ['a doc beside code: the whole suite covers its readers', ['CONTEXT.md', 'packages/lint/src/ratchet.ts'], checks],
  ['two parts: the union', ['packages/editor/src/styles.css', 'scripts/runtime-e2e-desktop-saves.mjs'], { ...editor, desktop: true }],
  ['the engine', ['packages/engine/src/game.ts'], everything],
  ['the MCP server', ['packages/mcp/src/server.ts'], everything],
  ['the lockfile', ['pnpm-lock.yaml'], everything],
  ['a manifest, even a private one', ['packages/lint/package.json'], everything],
  ['the project template, its README included', ['packages/editor/template/README.md'], everything],
  ['the workflow', ['.github/workflows/ci.yml'], everything],
  ['the scope script', ['scripts/ci-scope.mjs'], everything],
  ['a file no rule names', ['DESIGN.md', 'some-new-tool.config.js'], everything],
  ['no changed file', [], everything],
]

const PLAN = { checks: 'true', docs: 'false', doc_tests: '', dist: 'true', desktop: 'false', e2e: '["editor"]' }
const job = (result: string) => ({ result, outputs: {} })
const PASSED = {
  changes: { result: 'success', outputs: PLAN },
  checks: job('success'), docs: job('skipped'), dist: job('success'), desktop: job('skipped'), e2e: job('success'),
}
const VERDICTS: ReadonlyArray<readonly [string, object, readonly string[]]> = [
  ['the picked jobs passed and the others were skipped', PASSED, []],
  ['a job failed', { ...PASSED, dist: job('failure') }, ['dist: failure, expected success']],
  ['a job was cancelled', { ...PASSED, e2e: job('cancelled') }, ['e2e: cancelled, expected success']],
  ['a picked job was skipped', { ...PASSED, checks: job('skipped') }, ['checks: skipped, expected success']],
  ['a job outside the plan ran', { ...PASSED, desktop: job('failure') }, ['desktop: failure, expected skipped']],
  ['a job the plan does not know', { ...PASSED, extra: job('failure') }, ['extra: failure, expected success']],
  ['the detection failed', { ...PASSED, changes: job('failure') }, ['changes: failure']],
  ['the detection was cancelled', { ...PASSED, changes: job('cancelled') }, ['changes: cancelled']],
  ['the detection reported nothing', { ...PASSED, changes: job('success') }, ['changes reported no usable "e2e" output']],
  ['nothing at all', {}, ['changes: missing']],
]

let probed: { readonly groups: unknown, readonly policy: unknown, readonly plans: unknown, readonly verdicts: unknown }

beforeAll(() => {
  probed = native(`
    import { E2E_GROUPS, planFor, problemsIn } from './scripts/ci-scope.mjs';
    import { RUNTIME_E2E_GROUPS } from './scripts/runtime-e2e-policy.mjs';
    const readers = (names) => names.filter((name) => name === 'CONTEXT.md').map((name) => 'reads ' + name);
    console.log(JSON.stringify({
      groups: E2E_GROUPS,
      policy: Object.keys(RUNTIME_E2E_GROUPS),
      plans: ${JSON.stringify(CASES.map(([, files]) => files))}.map((files) => planFor(files, readers)),
      verdicts: ${JSON.stringify(VERDICTS.map(([, needs]) => needs))}.map(problemsIn),
    }));
  `) as typeof probed
})

it('knows every runtime e2e group, so none is ever left out of CI', () => {
  expect(probed.groups).toEqual(probed.policy)
  expect(probed.groups).toEqual(ALL)
})

it.each(CASES.map(([name, , plan], index) => ({ name, plan, index })))('plans the jobs for $name', ({ plan, index }) => {
  expect((probed.plans as unknown[])[index]).toEqual(plan)
})

it.each(VERDICTS.map(([name, , problems], index) => ({ name, problems, index })))('verify when $name', ({ problems, index }) => {
  expect((probed.verdicts as unknown[])[index]).toEqual(problems)
})

it('has verify always run and need every other job of ci.yml', () => {
  const workflow = readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8')
  const jobs = [...workflow.slice(workflow.indexOf('\njobs:\n')).matchAll(/^ {2}([a-z][\w-]*):$/gm)].map((match) => match[1])
  const verify = workflow.slice(workflow.indexOf('\n  verify:\n'))
  const needs = /^ {4}needs: \[([^\]]*)\]$/m.exec(verify)?.[1]?.split(',').map((name) => name.trim())
  expect(needs).toEqual(expect.arrayContaining(jobs.filter((name) => name !== 'verify')))
  expect(verify).toContain('\n    if: always()\n')
})

const repository = mkdtempSync(path.join(tmpdir(), 'waica-ci-scope-'))
afterAll(() => rmSync(repository, { recursive: true, force: true }))

it('reads the pull request from its merge commit, renames included, and fails on any other commit', () => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repository, stdio: 'pipe' })
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(repository, file)), { recursive: true })
    writeFileSync(path.join(repository, file), text)
  }
  const commit = (message: string) => { git('add', '-A'); git('commit', '-qm', message) }
  const plan = () => execFileSync(process.execPath, [SCRIPT, 'plan'], { cwd: repository, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, GITHUB_OUTPUT: '' } })

  git('init', '-q', '-b', 'main')
  write('docs/guide.md', 'a guide long enough to be detected as a rename\n')
  write('packages/x/src/guide.test.ts', "read('docs/guide.md')\n")
  commit('base')
  expect(plan).toThrow() // Not a merge commit.

  git('switch', '-qc', 'pr')
  write('docs/guide.md', 'changed\n')
  commit('doc')
  git('switch', '-q', 'main')
  write('packages/engine/src/game.ts', 'moved on\n')
  commit('main moves on')
  git('merge', '-q', '--no-ff', '-m', 'merge', 'pr')
  expect(plan()).toBe('1 changed file(s)\nchecks=false\ndocs=true\ndoc_tests=packages/x/src/guide.test.ts\ndist=false\ndesktop=false\ne2e=[]\n')

  git('switch', '-qc', 'rename')
  git('mv', 'packages/engine/src/game.ts', 'docs/game.md')
  commit('code becomes a doc')
  git('switch', '-q', 'main')
  git('merge', '-q', '--no-ff', '-m', 'merge', 'rename')
  expect(plan()).toContain('2 changed file(s)\nchecks=true\n')
})
