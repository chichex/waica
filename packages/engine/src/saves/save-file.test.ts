import { describe, expect, it } from 'vitest'
import { isSaveSlot, isSaveValue, parseSave, SAVE_FORMAT, type SaveFile, type SaveMigration } from './save-file.js'

// Issue #300: what a Save Slot's text must be, and how an older one is upgraded (ADR 0037).

const SAVE: SaveFile = {
  waicaSave: SAVE_FORMAT,
  version: 1,
  savedAt: '2026-12-10T12:00:00.000Z',
  scene: 'main',
  stats: { coins: 3, door: true, hero: 'knight' },
  data: { opened: ['north'] },
  entities: [{ path: ['Checkpoint East'], components: { Checkpoint: { active: true } } }],
}

const text = (value: unknown): string => JSON.stringify(value)
const current = { version: 1, migrations: {} }

describe('save slots', () => {
  it('accepts lowercase names of letters, digits, - and _ up to 64 characters', () => {
    for (const slot of ['auto', 'slot-1', 'a', '0_manual', 'x'.repeat(64)]) expect(isSaveSlot(slot)).toBe(true)
  })

  it('refuses names a file system or another case could confuse', () => {
    for (const slot of ['', 'Auto', '-x', '_x', '../x', 'a/b', 'a.json', 'x'.repeat(65), 'café', 7, null]) {
      expect(isSaveSlot(slot)).toBe(false)
    }
  })

  it('refuses the device names Windows reserves, which no <slot>.json file can have there (review of PR #310)', () => {
    for (const slot of ['con', 'prn', 'aux', 'nul', 'com0', 'com1', 'com9', 'lpt0', 'lpt1', 'lpt9']) expect(isSaveSlot(slot)).toBe(false)
    for (const slot of ['console', 'null', 'aux-1', 'com10', 'lpt', 'nul_2']) expect(isSaveSlot(slot)).toBe(true)
  })
})

describe('save values (review of PR #310)', () => {
  class Point {
    x = 1
  }

  it('accepts JSON: plain objects, null-prototype ones, arrays and finite numbers', () => {
    for (const value of [null, 'a', true, 2, [1, 'b'], { a: { b: [null] } }, Object.assign(Object.create(null) as object, { a: 1 })]) {
      expect(isSaveValue(value)).toBe(true)
    }
  })

  it('refuses objects JSON would turn into {} or a string, at the top or nested', () => {
    for (const value of [new Map([['a', 1]]), new Set([1]), new Date(0), new Point(), { a: new Map() }, [new Set()], Number.NaN]) {
      expect(isSaveValue(value)).toBe(false)
    }
  })
})

describe('parseSave', () => {
  it('reads back what capture wrote', () => {
    expect(parseSave(text(SAVE), current)).toEqual({ ok: true, save: SAVE })
  })

  it.each([
    ['not JSON', '{', 'it is not JSON'],
    ['a JSON array', '[]', 'it is not a JSON object'],
    ['another file', text({ hello: 1 }), 'it is not a waica save'],
    ['a newer engine', text({ ...SAVE, waicaSave: 2 }), 'it was written by a newer engine (save format 2)'],
    ['a fractional version', text({ ...SAVE, version: 1.5 }), 'its version is not a whole number from 1'],
    ['a numeric scene', text({ ...SAVE, scene: 4 }), 'its scene is not a name'],
    ['an object stat', text({ ...SAVE, stats: { coins: {} } }), 'its stats are not numbers, strings or booleans'],
    ['data that is a list', text({ ...SAVE, data: [] }), 'its data is not a JSON object'],
    ['an entity with no path', text({ ...SAVE, entities: [{ path: [], components: {} }] }), 'its entities are not { path, components } entries'],
  ])('refuses %s, saying why', (_what, slotText, reason) => {
    expect(parseSave(slotText, current)).toEqual({ ok: false, reason })
  })

  it('refuses a save from a newer version of the game rather than guess at it', () => {
    expect(parseSave(text({ ...SAVE, version: 3 }), current)).toEqual({
      ok: false,
      reason: 'it was written by a newer version of the game (save version 3; this build reads up to 1)',
    })
  })

  it('accepts a scene of null: a save taken with no scene loaded', () => {
    expect(parseSave(text({ ...SAVE, scene: null }), current)).toEqual({ ok: true, save: { ...SAVE, scene: null } })
  })
})

describe('migrations', () => {
  const renameStat: SaveMigration = (save) => {
    const { gold, ...stats } = save.stats
    return { ...save, stats: { ...stats, coins: gold ?? 0 } }
  }
  const moveScene: SaveMigration = (save) => ({ ...save, scene: save.scene === 'cave' ? 'caves' : save.scene })

  it('runs every step from the save’s version up to the build’s, in order, and stamps each version', () => {
    const old = { ...SAVE, version: 1, scene: 'cave', stats: { gold: 5 } }
    const parsed = parseSave(text(old), { version: 3, migrations: { 1: renameStat, 2: moveScene } })
    expect(parsed).toEqual({ ok: true, save: { ...old, version: 3, scene: 'caves', stats: { coins: 5 } } })
  })

  it('leaves the save as it was where a step is missing', () => {
    const parsed = parseSave(text(SAVE), { version: 2, migrations: {} })
    expect(parsed).toEqual({ ok: true, save: { ...SAVE, version: 2 } })
  })

  it('stamps the step’s version whatever the migration wrote', () => {
    const parsed = parseSave(text(SAVE), { version: 2, migrations: { 1: (save) => ({ ...save, version: 9 }) } })
    expect(parsed.ok && parsed.save.version).toBe(2)
  })

})

describe('migrations that misbehave', () => {
  it('hands a migration a copy: the save it reads is never the one it changed', () => {
    const seen: SaveFile[] = []
    const mutate: SaveMigration = (save) => {
      seen.push(save)
      save.data['touched'] = true
      return save
    }
    const parsed = parseSave(text(SAVE), { version: 2, migrations: { 1: mutate } })
    expect(parsed.ok && parsed.save.data).toEqual({ opened: ['north'], touched: true })
    expect(seen).toHaveLength(1)
  })

  it('refuses a save whose migration throws, naming the step', () => {
    const parsed = parseSave(text(SAVE), {
      version: 2,
      migrations: {
        1: () => {
          throw new Error('no such scene')
        },
      },
    })
    expect(parsed).toEqual({ ok: false, reason: 'its migration from version 1 threw (no such scene)' })
  })

  it('refuses a migration that returns something that is not a save', () => {
    const parsed = parseSave(text(SAVE), { version: 2, migrations: { 1: (save) => Object.assign(save, { stats: { coins: [1] } }) } })
    expect(parsed).toEqual({ ok: false, reason: 'after the migration from version 1, its stats are not numbers, strings or booleans' })
  })
})
