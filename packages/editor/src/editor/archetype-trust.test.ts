import { describe, expect, it, vi } from 'vitest'
import { trustArchetypePackage, trustQuestion } from './archetype-trust'
import guide from '../../../../docs/archetype-packages.md?raw'

const REQUEST = { project: '/games/arena', packageName: 'waica-archetype-arena', version: '1.0.0' }

/** A Storage over a plain map. */
function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  }
}

describe('trusting a third-party archetype (ADR 0051)', () => {
  it('says plainly that the package’s code runs in the editor and the game, unreviewed', () => {
    const question = trustQuestion(REQUEST)

    expect(question).toContain('waica-archetype-arena 1.0.0, which waica does not ship')
    expect(question).toContain("Its code runs inside the editor, with the editor's access to this project's files, and inside the game.")
    expect(question).toContain('waica did not review it.')
  })

  it('is quoted word for word in the archetype packages guide', () => {
    const asked = trustQuestion({ ...REQUEST, project: 'any' }).split('\n\n').slice(0, 2).join(' ')

    expect(guide.replace(/\n> /g, ' ')).toContain(asked)
  })

  it('asks once per project, package and version, and remembers a yes', () => {
    const storage = memoryStorage()
    const ask = vi.fn(() => true)

    expect(trustArchetypePackage(REQUEST, ask, storage)).toBe(true)
    expect(trustArchetypePackage(REQUEST, ask, storage)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(1)
    expect(trustArchetypePackage({ ...REQUEST, version: '1.1.0' }, ask, storage)).toBe(true)
    expect(trustArchetypePackage({ ...REQUEST, project: '/games/other' }, ask, storage)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(3)
  })

  it('remembers no for nothing: the next open asks again', () => {
    const storage = memoryStorage()
    const ask = vi.fn(() => false)

    expect(trustArchetypePackage(REQUEST, ask, storage)).toBe(false)
    expect(trustArchetypePackage(REQUEST, ask, storage)).toBe(false)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('still asks when storage is broken or unavailable', () => {
    const broken = memoryStorage()
    broken.setItem('waica:editor:trusted-archetypes', '{not json')
    vi.spyOn(broken, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const ask = vi.fn(() => true)

    expect(trustArchetypePackage(REQUEST, ask, broken)).toBe(true)
    expect(trustArchetypePackage(REQUEST, ask, null)).toBe(true)
    expect(ask).toHaveBeenCalledTimes(2)
  })
})
