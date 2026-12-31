// Decides which jobs of .github/workflows/ci.yml a pull request needs, from the
// files it changes, and checks at the end that exactly those jobs passed.
//
//   node scripts/ci-scope.mjs plan     reads git, writes the job outputs
//   node scripts/ci-scope.mjs verify   reads NEEDS (toJSON(needs)), exits 1 on any gap
//
// The CI job that runs `plan` installs nothing, so this file imports only Node.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/** Every group of RUNTIME_E2E_GROUPS; packages/mcp/src/ci-scope.test.ts holds the two lists equal. */
export const E2E_GROUPS = Object.freeze([
  'core', 'third-person', 'third-person-combat', 'third-person-respawn', 'shadows', 'editor', 'web-export',
])

const NOTHING = Object.freeze({ checks: false, dist: false, desktop: false, e2e: Object.freeze([]) })
const CHECKS = Object.freeze({ ...NOTHING, checks: true })
const EVERYTHING = Object.freeze({ checks: true, dist: true, desktop: true, e2e: E2E_GROUPS })

/**
 * What a changed file can break; the first match wins, and a file no rule names
 * runs everything. A rule may only leave a job out when nothing that job builds
 * or runs reads the file, so add one only after checking that.
 */
const RULES = Object.freeze([
  // The workflow and this script decide what runs: a change to them runs it all.
  [/^(\.github\/workflows\/ci\.yml|scripts\/ci-scope\.mjs)$/, EVERYTHING],
  // The project template ships inside generated Projects, its README included.
  [/^packages\/editor\/template\//, EVERYTHING],
  // test:dist reads the README packed with the engine.
  [/^packages\/engine\/README\.md$/, { ...NOTHING, dist: true }],
  // Documentation and agent files run no job, only the tests that read them (docTests).
  // A .md inside a package's src/ or assets/ is package data: the rules below, or everything.
  [/^(?!packages\/[^/]+\/(src|assets)\/).*\.md$|^\.claude\/|^\.pi\/|^\.github\//, NOTHING],
  [/(^|\/)package\.json$/, EVERYTHING],
  // Unit tests are left out of every build.
  [/^(packages|examples)\/[^/]+\/src\/.*\.test\.tsx?$/, CHECKS],
  // Private tools: nothing builds, packs or drives them.
  [/^packages\/(bench|lint)\//, CHECKS],
  // Only the CLI's bundled editor and the editor e2e group load the editor's sources.
  [/^packages\/editor\/src\//, { ...CHECKS, dist: true, e2e: ['editor'] }],
  // test:dist reads the built examples; the editor group opens one.
  [/^examples\//, { ...CHECKS, dist: true, e2e: ['editor'] }],
  // Only the core group plays these two; the editor bundles them.
  [/^packages\/archetype-(topdown|isometric)\//, { ...CHECKS, dist: true, e2e: ['core', 'editor'] }],
  [/^templates\/archetype\//, { ...CHECKS, e2e: ['editor'] }],
  // Generators a person runs by hand.
  [/^scripts\/(generate-[\w-]+|trim-character-glb|sync-scene)\.mjs$/, CHECKS],
  [/^scripts\/runtime-e2e-desktop(-saves|-compressed)?\.mjs$/, { ...CHECKS, desktop: true }],
  // test:dist runs the browser e2e too; the desktop smoke imports none of it.
  [/^scripts\/(runtime-e2e|test-runtime-e2e)[\w-]*\.mjs$/, { ...EVERYTHING, desktop: false }],
])

function needsOf(file) {
  return RULES.find(([pattern]) => pattern.test(file))?.[1] ?? EVERYTHING
}

/**
 * The jobs for `files`. `readersOf(names)` returns the test files that mention
 * any of those file names: a doc some test reads runs that test, so a doc-only
 * change cannot leave `main` red. The whole suite already includes them.
 */
export function planFor(files, readersOf) {
  if (files.length === 0) return { ...EVERYTHING, docTests: [] }
  const needs = files.map(needsOf)
  const checks = needs.some((need) => need.checks)
  return {
    checks,
    docTests: checks ? [] : readersOf([...new Set(files.map((file) => path.posix.basename(file)))]),
    dist: needs.some((need) => need.dist),
    desktop: needs.some((need) => need.desktop),
    e2e: E2E_GROUPS.filter((group) => needs.some((need) => need.e2e.includes(group))),
  }
}

/** The jobs that should have run, from the `plan` outputs; throws on an output it cannot read. */
function expectedJobs(outputs) {
  const flag = (name) => {
    if (outputs[name] === 'true' || outputs[name] === 'false') return outputs[name] === 'true'
    throw new Error(`changes reported no usable "${name}" output`)
  }
  const e2e = JSON.parse(outputs.e2e ?? 'null')
  if (!Array.isArray(e2e)) throw new Error('changes reported no usable "e2e" output')
  return { checks: flag('checks'), docs: flag('docs'), dist: flag('dist'), desktop: flag('desktop'), e2e: e2e.length > 0 }
}

/** Why `needs` (GitHub's toJSON(needs)) is not a pass; empty when it is. */
export function problemsIn({ changes, ...jobs }) {
  if (changes?.result !== 'success') return [`changes: ${changes?.result ?? 'missing'}`]
  let expected
  try {
    expected = expectedJobs(changes.outputs ?? {})
  } catch (error) {
    return [error.message]
  }
  return [...new Set([...Object.keys(expected), ...Object.keys(jobs)])].flatMap((job) => {
    const wanted = expected[job] === false ? 'skipped' : 'success'
    const result = jobs[job]?.result ?? 'missing'
    return result === wanted ? [] : [`${job}: ${result}, expected ${wanted}`]
  })
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean)
}

/** The pull request's own changes: its merge commit against the base it was merged into. */
function changedFiles() {
  git('rev-parse', '--verify', 'HEAD^2') // Throws unless HEAD is a merge commit.
  return git('diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD')
}

function testsMentioning(names) {
  const patterns = names.flatMap((name) => ['-e', name])
  try {
    return git('grep', '-lzF', ...patterns, '--', '*.test.ts', '*.test.tsx')
  } catch (error) {
    if (error.status === 1) return [] // git grep found nothing.
    throw error
  }
}

function plan() {
  const files = changedFiles()
  const { checks, docTests, dist, desktop, e2e } = planFor(files, testsMentioning)
  const outputs = { checks, docs: docTests.length > 0, doc_tests: docTests.join(' '), dist, desktop, e2e: JSON.stringify(e2e) }
  const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`).join('')
  process.stdout.write(`${files.length} changed file(s)\n${lines}`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines)
}

function verify() {
  const problems = problemsIn(JSON.parse(process.env.NEEDS ?? '{}'))
  process.stdout.write(problems.length > 0 ? `${problems.join('\n')}\n` : 'every job this pull request needs passed\n')
  if (problems.length > 0) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = { plan, verify }[process.argv[2]]
  if (!command) throw new Error('usage: ci-scope.mjs plan|verify')
  command()
}
