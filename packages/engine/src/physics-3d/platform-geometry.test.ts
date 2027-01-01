import { beforeAll, expect, it } from 'vitest'
import { cast, touchNormal, type PosedShape } from './platform-geometry.js'
import { loadRapier } from './rapier-module.js'

let RAPIER: Awaited<ReturnType<typeof loadRapier>>
beforeAll(async () => {
  RAPIER = await loadRapier()
})

const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 }
const lift = (y: number): PosedShape => ({ shape: new RAPIER.Cuboid(1, 0.2, 1), rotation: UPRIGHT, at: { x: 0, y: Math.fround(y), z: 0 } })
/** A capsule whose top is at y = 0.6. */
const character = (): PosedShape => ({ shape: new RAPIER.Capsule(0.3, 0.3), rotation: UPRIGHT, at: { x: 0, y: 0, z: 0 } })
const DOWN = { x: 0, y: -1 / 60, z: 0 }

it('reads the contact of a face that rests on a shape, where a cast from there reports nothing', () => {
  // The lift's bottom face is a tenth of a micron over the capsule's top.
  const resting = lift(0.8000001)
  expect(cast(resting, character(), { delta: DOWN })).toBeNull()
  expect(cast(resting, character(), { delta: DOWN, gap: 1e-5 })).toBeNull()
  const normal = touchNormal(resting, character(), DOWN)
  expect(normal?.y).toBeCloseTo(-1, 6)
})

it('answers nothing for a face that is apart, that moves away, or that slides along the contact', () => {
  expect(touchNormal(lift(0.81), character(), DOWN)).toBeNull()
  expect(touchNormal(lift(0.8000001), character(), { x: 0, y: 1 / 60, z: 0 })).toBeNull()
  expect(touchNormal(lift(0.8000001), character(), { x: 1 / 60, y: 0, z: 0 })).toBeNull()
})
