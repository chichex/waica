import { describe, expect, it } from 'vitest'
import { THREE } from '@waica/engine'
import {
  copiesText,
  DEFAULT_COPIES_BRUSH,
  eraseCopies,
  paintCopies,
  spacingOf,
  standingCopies,
  withBrushOption,
  type CopiesBrush,
  type CopiesBrushOption,
  type PaintedGround,
  type StandingCopy,
} from './model-copies-brush'
import { matrixOf, placesOf, seededChance } from './test-copies-brush'

const ORIGIN = new THREE.Matrix4()

const brushOf = (options: Partial<CopiesBrush>): CopiesBrush => ({ ...DEFAULT_COPIES_BRUSH, entity: 'Grass', mode: 'paint', ...options })

/** A move along x, on the ground. */
const alongX = (from: number, to: number): THREE.Line3 => new THREE.Line3(new THREE.Vector3(from, 0, 0), new THREE.Vector3(to, 0, 0))

/** A flat ground at y = 0. */
const flat = (frame = ORIGIN): PaintedGround => ({ frame, random: seededChance(), surfaceAt: (spot) => spot.clone().setY(0) })

/** What the brush leaves after going `times` over the same path of `ground`. */
function painted(brush: CopiesBrush, { path = alongX(-5, 5), ground = flat(), times = 10, there = [] as readonly StandingCopy[] } = {}): readonly StandingCopy[] {
  let copies = there
  for (let time = 0; time < times; time += 1) copies = paintCopies(copies, { brush, path }, ground)
  return copies
}

/** The distance between the two that are closest. */
function closest(copies: readonly StandingCopy[]): number {
  return Math.min(...copies.flatMap(({ at }, index) => copies.slice(index + 1).map((other) => at.distanceTo(other.at))))
}

describe('the spacing of painted copies (issue #489)', () => {
  it.each([
    [0.25, 2],
    [1, 1],
    [9, 1 / 3],
  ])('at %s per m² leaves %s m between any two, the ones that were there included', (density, spacing) => {
    const there = standingCopies([{ position: [0, 0, 0] }, { position: [4, 0, 1] }], ORIGIN)
    const copies = painted(brushOf({ density, radius: 3 }), { there })

    expect(spacingOf({ density })).toBeCloseTo(spacing, 10)
    expect(copies.length).toBeGreaterThan(there.length + 5)
    expect(copies.slice(0, 2)).toEqual(there)
    expect(closest(copies)).toBeGreaterThanOrEqual(spacing)
    // The text rounds to a tenth of a millimetre.
    expect(closest(standingCopies(placesOf(copiesText(copies)), ORIGIN))).toBeGreaterThan(spacing - 0.001)
  })

  it('leaves no stretch of a fast drag bare', () => {
    const copies = painted(brushOf({ density: 1, radius: 1 }), { path: alongX(-10, 10), times: 1 })
    for (let x = -10; x <= 10; x += 0.5) {
      const nearest = Math.min(...copies.map(({ at }) => at.distanceTo(new THREE.Vector3(x, 0, 0))))
      // The brush, the room that a copy keeps, and what the path has between two tries.
      expect(nearest, `at x ${x}`).toBeLessThan(1 + 1 + 1)
    }
  })
})

describe('the size of the brush (issue #489)', () => {
  /** A table whose edge is at x = 0: beyond it, the ground is ten metres down. */
  const edge = (): PaintedGround => ({ ...flat(), surfaceAt: (spot) => spot.clone().setY(spot.x > 0 ? -10 : 0) })
  const farthest = (copies: readonly StandingCopy[]): number => Math.max(...copies.map(({ at }) => at.length()))

  it.each([1, 3])('of %s m paints nothing farther from the pointer, also beside an edge', (radius) => {
    for (const ground of [flat(), edge()]) {
      const copies = painted(brushOf({ density: 4, radius }), { path: alongX(0, 0), ground })
      expect(copies.length).toBeGreaterThan(3)
      expect(farthest(copies)).toBeLessThanOrEqual(radius)
      expect(farthest(copies)).toBeGreaterThan(radius / 2)
    }
  })

  it('leaves nothing where there is no surface', () => {
    expect(painted(brushOf({}), { ground: { ...flat(), surfaceAt: () => null } })).toEqual([])
  })

  it('is what the eraser takes, all along its path, and nothing else', () => {
    const copies = standingCopies([[0, 0], [2, 1], [2, 1.01], [5, 0], [5.01, 0], [-1, 0], [-1.01, 0]].map(([x = 0, z = 0]) => ({ position: [x, 0, z] })), ORIGIN)
    const left = eraseCopies(copies, { brush: brushOf({ mode: 'erase', radius: 1 }), path: alongX(0, 4) })
    expect(left.map(({ at }) => [at.x, at.z])).toEqual([[2, 1.01], [5.01, 0], [-1.01, 0]])
  })

  it('counts height too, so a wider eraser takes what is left in the air', () => {
    const copies = standingCopies([{ position: [0, 1, 0] }, { position: [0, 3, 0] }], ORIGIN)
    const leftBy = (radius: number): number[] => eraseCopies(copies, { brush: brushOf({ mode: 'erase', radius }), path: alongX(0, 0) }).map(({ at }) => at.y)
    expect([leftBy(1), leftBy(3)]).toEqual([[3], []])
  })
})

describe('the variation between copies (issue #489)', () => {
  it('of 0 leaves them all as the model is', () => {
    const places = placesOf(copiesText(painted(brushOf({ turn: 0, scale: 0 }))))
    expect(places.length).toBeGreaterThan(5)
    for (const { rotation, scale } of places) expect([rotation, scale]).toEqual([[0, 0, 0], [1, 1, 1]])
  })

  it('turns them about the vertical and scales them evenly, each its own way within what was asked', () => {
    const places = placesOf(copiesText(painted(brushOf({ turn: 60, scale: 50, density: 4 }))))
    const turns = places.map(({ rotation: [x, y, z] }) => {
      expect([x, z]).toEqual([0, 0])
      return y
    })
    const sizes = places.map(({ scale: [x, y, z] }) => {
      expect([y, z]).toEqual([x, x])
      return x
    })
    expect(new Set(turns).size).toBe(places.length)
    expect(new Set(sizes).size).toBe(places.length)
    expect([Math.min(...turns) >= -60, Math.min(...turns) < -30, Math.max(...turns) <= 60, Math.max(...turns) > 30]).toEqual([true, true, true, true])
    expect([Math.min(...sizes) >= 0.5, Math.min(...sizes) < 0.75, Math.max(...sizes) <= 1.5, Math.max(...sizes) > 1.25]).toEqual([true, true, true, true])
  })

  it('keeps a model that its entity stands up standing, and its size', () => {
    // Modelled lying down, its height along z: the entity stands it up, twice as big.
    const frame = matrixOf({ position: [3, 1, -2], rotation: [-90, 0, 0], scale: [2, 2, 2] })
    const copies = painted(brushOf({ turn: 180, scale: 0 }), { ground: flat(frame) })
    for (const { copy, at } of copies) {
      const world = frame.clone().multiply(matrixOf(copy))
      const height = new THREE.Vector3(0, 0, 1).applyMatrix4(world).sub(at)
      expect(new THREE.Vector3().setFromMatrixPosition(world).distanceTo(at)).toBeLessThan(1e-6)
      expect(height.distanceTo(new THREE.Vector3(0, 2, 0))).toBeLessThan(1e-6)
    }
  })
})

describe('an entity scaled to nothing along an axis (issue #489)', () => {
  const FLAT = matrixOf({ position: [1, 0, 2], rotation: [0, 30, 20], scale: [1, 0, 1] })
  const TURNED_CHILD = FLAT.clone().multiply(matrixOf({ position: [0, 1, 0], rotation: [10, 20, 30] }))

  it.each([
    ['its own scale', FLAT],
    ['the one of its parent', TURNED_CHILD],
  ])('takes no new copy, by %s, and keeps the ones it had', (_whose, frame) => {
    const there = standingCopies([{ position: [4, 0, 1] }], frame)
    expect(painted(brushOf({}), { ground: flat(frame), there })).toEqual(there)
  })
})

describe('the options and the text of the brush (issue #489)', () => {
  it.each<[CopiesBrushOption, number, number]>([
    ['radius', 0, 0.1],
    ['radius', 1000, 50],
    ['density', -1, 0.01],
    ['density', 1000, 100],
    ['turn', -5, 0],
    ['turn', 400, 180],
    ['scale', -5, 0],
    ['scale', 100, 90],
    ['radius', 7, 7],
  ])('hold %s at %s to %s', (option, value, held) => {
    expect(withBrushOption(brushOf({}), option, value)).toEqual(brushOf({ [option]: held }))
  })

  it('stay as they were for what is no number', () => {
    expect(withBrushOption(brushOf({ radius: 7 }), 'radius', Number.NaN)).toEqual(brushOf({ radius: 7 }))
  })

  it('writes a text that is read back the same, and the empty one for no copies', () => {
    const copies = painted(brushOf({ density: 4 }), { there: standingCopies([{ position: [1.25, 0, 3] }], ORIGIN) })
    const text = copiesText(copies)
    const places = placesOf(text)

    expect(places).toHaveLength(copies.length)
    expect(copiesText(standingCopies(places, ORIGIN))).toBe(text)
    for (const [index, { at }] of copies.entries()) expect(at.distanceTo(new THREE.Vector3(...(places[index]?.position ?? [])))).toBeLessThan(0.001)
    expect(copiesText([])).toBe('')
  })
})
