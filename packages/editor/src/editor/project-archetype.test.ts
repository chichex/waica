import { ARCHETYPE as TOPDOWN } from '@waica/archetype-topdown'
import { describe, expect, it, vi } from 'vitest'
import { MemFS } from '../fs/project-fs'
import type { PackageArchetypeDeps } from '../project/package-archetype'
import { loadProjectArchetype } from './project-archetype'

vi.mock('./play-runner', () => ({ createPackageModule: vi.fn(), execute: vi.fn() }))

/** Deps whose trust says no: a test that reaches them learns the package path was taken. */
function refusing(): PackageArchetypeDeps {
  return {
    runner: { createModule: () => '', execute: () => Promise.resolve({}), assetUrl: () => '' },
    trust: () => false,
    builtInIds: ['topdown'],
  }
}

describe('loadProjectArchetype (ADR 0051)', () => {
  it('opens a shipped archetype by id, even when game.json names its package', async () => {
    const fs = new MemFS('game', {})
    const deps = vi.fn(refusing)

    expect(await loadProjectArchetype(fs, { archetype: 'topdown' }, deps)).toBe(TOPDOWN)
    expect(await loadProjectArchetype(fs, { archetype: 'topdown', archetypePackage: '@waica/archetype-topdown' }, deps)).toBe(TOPDOWN)
    expect(deps).not.toHaveBeenCalled()
  })

  it('loads any other package from the project’s install', async () => {
    const fs = new MemFS('game', {
      'node_modules/waica-archetype-arena/package.json': JSON.stringify({ name: 'waica-archetype-arena', version: '2.0.0', exports: { './manifest': './manifest.js' } }),
    })

    await expect(loadProjectArchetype(fs, { archetype: 'arena', archetypePackage: 'waica-archetype-arena' }, refusing)).rejects.toThrowError(
      'waica-archetype-arena 2.0.0 was not trusted',
    )
  })

  it('names archetypePackage when an id is unknown and no package is named', async () => {
    await expect(loadProjectArchetype(new MemFS('game', {}), { archetype: 'arena' }, refusing)).rejects.toThrowError('as "archetypePackage"')
  })
})
