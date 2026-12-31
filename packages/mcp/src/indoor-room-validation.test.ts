import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { validateProject } from './validation.js'

// Issues #435 and #475: the benchmark's reference scenes, the indoor room and the
// night forest, are Projects like any other, so validate_project reads their
// scene, the archetype's `waica:tp-*` models it names and the Knight's clip.

// It loads a whole Project cold, its packages included, as stock-projects-validation.test.ts does.
it.each(['indoor-room', 'night-forest'])('finds nothing to report in the reference scene %s', { timeout: 30_000 }, async (project) => {
  const report = await validateProject(fileURLToPath(new URL(`../../bench/${project}`, import.meta.url)))

  expect(report.findings).toEqual([])
  expect(report.ok).toBe(true)
})
