import { describe, expect, it, vi } from 'vitest'
import { watchProperties } from './property-watch'

const KEYS = ['x', 'y']

describe('watchProperties', () => {
  it('tells of every write that changes a watched property, and of no other', () => {
    const point = { x: 1, y: 2, z: 3 }
    const changed = vi.fn()
    expect(watchProperties(point, KEYS, changed)).toBe(true)

    point.x = 1
    point.z = 9
    expect(changed).not.toHaveBeenCalled()
    point.x = 5
    Object.assign(point, { y: 7 })
    expect(changed).toHaveBeenCalledTimes(2)
    expect(point).toEqual({ x: 5, y: 7, z: 9 })
  })

  it('leaves the object reading and enumerating as it did, each one with its own values', () => {
    const first = { x: 1, y: 2, z: 3 }
    const second = { x: 4, y: 5, z: 6 }
    for (const point of [first, second]) watchProperties(point, KEYS, () => {})
    second.x = 40

    expect(Object.keys(first)).toEqual(['x', 'y', 'z'])
    expect(JSON.stringify(first)).toBe('{"x":1,"y":2,"z":3}')
    expect({ ...second }).toEqual({ x: 40, y: 5, z: 6 })
  })

  it('keeps a zero its sign, though writing it changes nothing', () => {
    const point = { x: 0, y: 0 }
    watchProperties(point, KEYS, () => {})
    point.x = -0
    expect(Object.is(point.x, -0)).toBe(true)
  })
})

describe('watchProperties on an object watched already, or that it cannot watch', () => {
  it('watched again, tells only the last one who asked', () => {
    const point = { x: 1, y: 2 }
    const [first, last] = [vi.fn(), vi.fn()]
    watchProperties(point, KEYS, first)
    expect(watchProperties(point, KEYS, last)).toBe(true)
    point.y = 3
    expect([first.mock.calls.length, last.mock.calls.length]).toEqual([0, 1])
  })

  it('refuses an object with a watched property that is not plain, and leaves it as it was', () => {
    const computed = { x: 1, get y() { return 2 } }
    const refused = [computed, Object.freeze({ x: 1, y: 2 }), Object.preventExtensions({ x: 1, y: 2 }), { x: 1 }]
    for (const target of refused) {
      expect(watchProperties(target, KEYS, () => {})).toBe(false)
      expect(Object.getOwnPropertyDescriptor(target, 'x')).toHaveProperty('value', 1)
    }
  })
})
