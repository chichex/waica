import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { validateProject } from './validation.js'

// Issue #435: the benchmark's indoor room is a Project like any other, so
// validate_project reads its scene, the archetype's `waica:tp-*` models it names
// and the Knight's clip.

const ROOM = fileURLToPath(new URL('../../bench/indoor-room', import.meta.url))

// It loads a whole Project cold, its packages included, as stock-projects-validation.test.ts does.
it('finds nothing to report in the indoor reference scene', { timeout: 30_000 }, async () => {
  const report = await validateProject(ROOM)

  expect(report.findings).toEqual([])
  expect(report.ok).toBe(true)
})
