import path from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { createProject } from './create-project.js'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, tempDir } from './test-helpers.js'
import { validateProject } from './validation.js'

// Issue #347: the stock demos use a Door on interact (top-down), Shooters
// (the platformer's player and turret), a Spawner (top-down) and a
// root-motion roll (third person), and raise none of the new findings.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const NEW_CODES = new Set([
  'door-interact-never-opens',
  'shooter-without-projectile',
  'projectile-without-hitbox',
  'spawner-loop',
  'invalid-root-motion',
  'root-motion-without-skeleton',
  'root-motion-without-root-track',
])

it.each(['platformer', 'topdown', 'isometric', 'third-person'] as const)('the %s demo raises none of the wiring and root-motion findings', async (archetype) => {
  const parent = await tempDir()
  roots.push(parent)
  const project = path.join(parent, `${archetype}-demo`)
  await createProject(project, 'demo', archetype)
  const { findings } = await validateProject(project)
  expect(findings.filter((finding) => NEW_CODES.has(finding.code))).toEqual([])
})
