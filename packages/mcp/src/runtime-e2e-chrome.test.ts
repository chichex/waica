import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Runs the browser e2e's own `discoverChrome` with `WAICA_E2E_CHROME` set to `pinned`; reports what the e2e would do. */
function discoverWith(pinned: string): { chrome?: { executablePath: string; version: string }; error?: string } {
  const script = `
    import { discoverChrome } from './scripts/runtime-e2e.mjs';
    try {
      console.log(JSON.stringify({ chrome: await discoverChrome({ WAICA_E2E_CHROME: ${JSON.stringify(pinned)} }) }));
    } catch (error) {
      console.log(JSON.stringify({ error: error.message }));
    }
  `
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
  })) as { chrome?: { executablePath: string; version: string }; error?: string }
}

let dir = ''
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'waica-e2e-chrome-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

it('drives the browser WAICA_E2E_CHROME names, reporting its own version (issue #262)', () => {
  const fake = path.join(dir, 'chrome')
  writeFileSync(fake, '#!/bin/sh\necho "Google Chrome for Testing 158.0.8127.88"\n')
  chmodSync(fake, 0o755)
  const seen = discoverWith(fake)
  expect(seen.error).toBeUndefined()
  expect(seen.chrome?.version).toBe('Google Chrome for Testing 158.0.8127.88')
})

it('fails when the named browser is missing, instead of falling back to another Chrome', () => {
  const seen = discoverWith(path.join(dir, 'no-such-chrome'))
  expect(seen.chrome).toBeUndefined()
  expect(seen.error).toContain('WAICA_E2E_CHROME=')
  expect(seen.error).toContain('is not a runnable browser')
})

it('fails when the named file is not an executable browser', () => {
  const notExecutable = path.join(dir, 'chrome')
  writeFileSync(notExecutable, 'not a program')
  chmodSync(notExecutable, 0o644)
  expect(discoverWith(notExecutable).error).toContain('is not a runnable browser')
})
