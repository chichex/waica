import { describe, expect, it } from 'vitest'
import { DEFAULT_GAME_SETTINGS, parseGameSettings, serializeGameSettings } from './game'

describe('parseGameSettings', () => {
  it('defaults on a missing file', () => {
    expect(parseGameSettings(null)).toEqual(DEFAULT_GAME_SETTINGS)
  })

  it('defaults on broken JSON', () => {
    expect(parseGameSettings('{oops')).toEqual(DEFAULT_GAME_SETTINGS)
  })

  it('reads a fixed resolution', () => {
    const text = serializeGameSettings({
      archetype: 'platformer',
      resolution: { mode: 'fixed', width: 320, height: 180 },
      pixelsPerUnit: 16,
    })
    expect(parseGameSettings(text).resolution).toEqual({ mode: 'fixed', width: 320, height: 180 })
  })

  it('reads pixels per unit', () => {
    const text = JSON.stringify({ waicaGame: 1, pixelsPerUnit: 32 })
    expect(parseGameSettings(text).pixelsPerUnit).toBe(32)
  })

  it('drops junk entries but keeps the valid ones', () => {
    const settings = parseGameSettings(
      JSON.stringify({
        waicaGame: 1,
        resolution: { mode: 'fixed', width: -5, height: 'x' },
        pixelsPerUnit: -3,
      }),
    )
    expect(settings.resolution.mode).toBe('fixed')
    expect(settings.resolution.width).toBe(DEFAULT_GAME_SETTINGS.resolution.width)
    expect(settings.resolution.height).toBe(DEFAULT_GAME_SETTINGS.resolution.height)
    expect(settings.pixelsPerUnit).toBe(DEFAULT_GAME_SETTINGS.pixelsPerUnit)
  })

  it('round-trips through serialize', () => {
    const settings = {
      archetype: 'platformer',
      resolution: { mode: 'fill' as const, width: 800, height: 600 },
      pixelsPerUnit: 24,
    }
    expect(parseGameSettings(serializeGameSettings(settings))).toEqual(settings)
  })

  it('reads the package a third-party archetype comes from, and drops one that is not a package name (ADR 0051)', () => {
    const named = parseGameSettings(JSON.stringify({ archetype: 'arena', archetypePackage: '@acme/waica-arena' }))
    expect(named).toMatchObject({ archetype: 'arena', archetypePackage: '@acme/waica-arena' })
    expect(parseGameSettings(serializeGameSettings(named))).toEqual(named)
    expect(parseGameSettings(JSON.stringify({ archetype: 'arena', archetypePackage: '../escape' })).archetypePackage).toBeUndefined()
    expect(parseGameSettings(JSON.stringify({ archetype: 'platformer' }))).not.toHaveProperty('archetypePackage')
  })
})

describe('the desktop block (issue #200 CA-24)', () => {
  const desktop = { fullscreen: false, scale: 2, steam: { appId: 480, achievements: ['first-kill'], stats: [] } }

  it('is kept as written, for the export modal and for the next save', () => {
    const settings = parseGameSettings(JSON.stringify({ waicaGame: 1, archetype: 'platformer', desktop }))
    expect(settings.desktop).toEqual(desktop)
    expect(JSON.parse(serializeGameSettings(settings))).toMatchObject({ desktop })
  })

  it('is left out when game.json has none, or one that is not an object', () => {
    expect(parseGameSettings(JSON.stringify({ waicaGame: 1 }))).not.toHaveProperty('desktop')
    expect(parseGameSettings(JSON.stringify({ waicaGame: 1, desktop: [1] }))).not.toHaveProperty('desktop')
  })
})

describe('saving over the file on disk (review of #217 and #218)', () => {
  const settings = { ...parseGameSettings(null), pixelsPerUnit: 32, desktop: { scale: 1 } }

  it('replaces only the keys the editor edits, keeping every other key where it was, desktop from disk included', () => {
    const onDisk = JSON.stringify({ title: 'Hero Quest', waicaGame: 1, pixelsPerUnit: 16, desktop: { scale: 3 } })
    const saved = serializeGameSettings(settings, onDisk)
    expect(Object.keys(JSON.parse(saved) as object)).toEqual(['title', 'waicaGame', 'pixelsPerUnit', 'desktop', 'archetype', 'resolution'])
    expect(JSON.parse(saved)).toMatchObject({ title: 'Hero Quest', pixelsPerUnit: 32, desktop: { scale: 3 } })
  })

  it('drops a desktop block the file on disk no longer has', () => {
    expect(JSON.parse(serializeGameSettings(settings, JSON.stringify({ waicaGame: 1 })))).not.toHaveProperty('desktop')
  })

  it('falls back to the settings, with the desktop block they were read with, when the file on disk is missing or broken', () => {
    expect(JSON.parse(serializeGameSettings(settings, null))).toMatchObject({ pixelsPerUnit: 32, desktop: { scale: 1 } })
    expect(JSON.parse(serializeGameSettings(settings, '{ broken'))).toMatchObject({ pixelsPerUnit: 32, desktop: { scale: 1 } })
  })
})
