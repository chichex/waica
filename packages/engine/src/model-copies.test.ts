import { describe, expect, it } from 'vitest'
import { readModelCopies, writeModelCopies, type ModelCopy } from './model-copies.js'

const ONE = '1 2 3 0 90 0 1 1 1'

describe('the text of a Model’s copies (issue #482)', () => {
  it('goes there and back in the same order, rounded to four decimals', () => {
    const copies: ModelCopy[] = [
      { position: [1.234567, 0, -20], rotation: [0, 359.99999, 12.5], scale: [0.98, 1, 2] },
      { position: [-3, 0.00001, 4] },
    ]

    const text = writeModelCopies(copies)

    expect(text).toBe('1.2346 0 -20 0 360 12.5 0.98 1 2;-3 0 4 0 0 0 1 1 1')
    expect(readModelCopies(text)).toEqual({
      problem: null,
      places: [
        { position: [1.2346, 0, -20], rotation: [0, 360, 12.5], scale: [0.98, 1, 2] },
        { position: [-3, 0, 4], rotation: [0, 0, 0], scale: [1, 1, 1] },
      ],
    })
  })

  it('holds thousands of them, each where it was', () => {
    const copies = Array.from({ length: 5000 }, (_, index): ModelCopy => ({ position: [index, 0, -1 - index] }))

    const { places, problem } = readModelCopies(writeModelCopies(copies))

    expect(problem).toBeNull()
    expect(places.map(({ position }) => position)).toEqual(copies.map(({ position }) => position))
  })

  it('takes several spaces and line breaks as one space', () => {
    expect(readModelCopies(`  1  2\n3 0 90\t0 1 1 1 ;${ONE}`).places).toEqual(readModelCopies(`${ONE};${ONE}`).places)
  })

  it('has no copies and no problem when it is empty: a plain Model', () => {
    expect(readModelCopies('')).toEqual({ places: [], problem: null })
  })
})

describe('copies that cannot be read (issue #482)', () => {
  it.each([
    ['fewer numbers', `${ONE};1 2 3`, 'copy 2 of 2 has 3 numbers instead of 9'],
    ['more numbers', `${ONE} 5`, 'copy 1 of 1 has 10 numbers instead of 9'],
    ['nothing after the last separator', `${ONE};`, 'copy 2 of 2 has 0 numbers instead of 9'],
    ['only spaces', '  ', 'copy 1 of 1 has 0 numbers instead of 9'],
    ['a word', '1 2 three 0 0 0 1 1 1', 'copy 1 of 1 has "three" where a finite number goes'],
    ['Infinity', '1 Infinity 3 0 0 0 1 1 1', 'copy 1 of 1 has Infinity where a finite number goes'],
    ['a number too large', '1 2 -1e999 0 0 0 1 1 1', 'copy 1 of 1 has -Infinity where a finite number goes'],
    ['a negative scale', `${ONE};1 2 3 0 0 0 1 -1 1`, 'copy 2 of 2 has a negative scale; what is mirrored needs a Model of its own'],
  ])('a text with %s says which copy, and leaves none', (_, text, problem) => {
    expect(readModelCopies(text)).toEqual({ places: [], problem })
  })

  it.each([
    ['NaN', [{ position: [0, 0, 0] }, { position: [0, Number.NaN, 0] }], 'copy 2 of 2 has NaN where a finite number goes'],
    ['a text for a number', [{ position: [0, '1', 0] }], 'copy 1 of 1 has "1" where a finite number goes'],
    ['a negative scale', [{ position: [0, 0, 0], scale: [1, 1, -2] }], 'copy 1 of 1 has a negative scale; what is mirrored needs a Model of its own'],
    ['null for a copy', [null], 'copy 1 of 1 is null and not a { position, rotation, scale }'],
    ['a hole', new Array<unknown>(2), 'copy 1 of 2 is undefined and not a { position, rotation, scale }'],
    ['no position', [{ rotation: [0, 0, 0] }], 'copy 1 of 1 has no position of three numbers'],
    ['a position of two', [{ position: [1, 2] }], 'copy 1 of 1 has no position of three numbers'],
    ['null for a rotation', [{ position: [1, 2, 3], rotation: null }], 'copy 1 of 1 has no rotation of three numbers'],
    ['one number for a scale', [{ position: [1, 2, 3], scale: 2 }], 'copy 1 of 1 has no scale of three numbers'],
  ])('a list with %s goes by the same rule', (_, list: unknown, problem) => {
    expect(readModelCopies(list)).toEqual({ places: [], problem })
  })

  it.each([[null, 'null'], [undefined, 'undefined'], [5, '5'], [true, 'boolean'], [{}, 'object']])('neither a text nor a list, %s, is a problem and not an exception', (value, shown) => {
    expect(readModelCopies(value)).toEqual({ places: [], problem: `it must be a text or a list of copies; got ${shown}` })
  })

  it('are not written either, and neither is an empty list, which has no text of its own', () => {
    expect(() => writeModelCopies([{ position: [0, Number.NaN, 0] }])).toThrow(RangeError)
    expect(() => writeModelCopies([])).toThrow('an empty list has no text')
  })
})
