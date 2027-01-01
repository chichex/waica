import { describe, expect, it } from 'vitest'
import { hasNoRow } from './component-meta'

// Which rows a Model shows when it is a ground with heights and when it is not (issue #498).

const GROUND_KEYS = ['heightmap', 'width', 'length', 'maxHeight', 'texture', 'texturePeriod']
const EXCLUDED_BY_A_GROUND = ['src', 'shape', 'size', 'lighter', 'drawDistance', 'wind', 'windSpeed', 'windMaterials']
const SHARED = ['color', 'castShadows', 'receiveShadows', 'matte']

const rows = (props: Record<string, unknown> | undefined, keys: readonly string[]): string[] =>
  keys.filter((key) => !hasNoRow({ type: 'Model', ...(props && { props }) }, key))

describe('the rows of a Model (issue #498)', () => {
  it.each([[undefined], [{}], [{ src: 'src/art/pine.glb', width: 3 }]])('shows no ground field on a Model that names no heightmap: %j', (props) => {
    expect(rows(props, GROUND_KEYS)).toEqual([])
    expect(rows(props, [...EXCLUDED_BY_A_GROUND, ...SHARED])).toEqual([...EXCLUDED_BY_A_GROUND, ...SHARED])
  })

  it('shows the ground fields, and not what a ground excludes, on a Model that names a heightmap', () => {
    const ground = { heightmap: 'src/art/hills.png', width: 200, length: 200, maxHeight: 12 }
    expect(rows(ground, GROUND_KEYS)).toEqual(GROUND_KEYS)
    expect(rows(ground, EXCLUDED_BY_A_GROUND)).toEqual([])
    expect(rows(ground, SHARED)).toEqual(SHARED)
  })

  it('never shows the copies, and leaves other components alone', () => {
    expect(hasNoRow({ type: 'Model', props: { heightmap: 'src/art/hills.png' } }, 'copies')).toBe(true)
    expect(hasNoRow({ type: 'Model' }, 'copies')).toBe(true)
    expect(hasNoRow({ type: 'Sprite', props: {} }, 'width')).toBe(false)
  })

  it('never shows the group of materials, which is written in the scene file (issue #515)', () => {
    expect(hasNoRow({ type: 'Model', props: { heightmap: 'src/art/hills.png', groundMaterials: { layers: [{ color: '#907448' }] } } }, 'groundMaterials')).toBe(true)
    expect(hasNoRow({ type: 'Model' }, 'groundMaterials')).toBe(true)
  })
})
