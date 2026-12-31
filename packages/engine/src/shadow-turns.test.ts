import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { SHADOW_FADE_STEPS, ShadowTurns, type ShadowCandidate, type ShadowView } from './shadow-turns.js'

type Candidate = ShadowCandidate<string>

/** A point light on the x axis, 10 strong and reaching 10 units unless told otherwise. */
function lamp(light: string, x: number, { intensity = 10, range = 10 }: { intensity?: number; range?: number } = {}): Candidate {
  const position = new THREE.Vector3(x, 0, 0)
  return { light, intensity, range, position, reach: new THREE.Sphere(position, range) }
}

/** A camera that looks at (x, 0, 0) from 20 units away and sees 10 units to each side of it. */
function lookingAt(x: number): ShadowView {
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 100)
  camera.position.set(x, 0, 20)
  camera.updateMatrixWorld()
  const seen = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  return { focus: new THREE.Vector3(x, 0, 0), frustum: new THREE.Frustum().setFromProjectionMatrix(seen) }
}

function settled(limit: number, candidates: Candidate[], view: ShadowView): ShadowTurns<string> {
  const turns = new ShadowTurns<string>(limit)
  turns.settle(candidates, view)
  return turns
}

describe('the choice', () => {
  it('gives the turn to the nearest of two equal lights', () => {
    expect(settled(1, [lamp('far', 6), lamp('near', 1)], lookingAt(0)).holders).toEqual(['near'])
  })

  it('weighs intensity and reach against nearness', () => {
    expect(settled(1, [lamp('near', 1), lamp('strong', 6, { intensity: 40 })], lookingAt(0)).holders).toEqual(['strong'])
    expect(settled(1, [lamp('near', 3, { range: 2 }), lamp('wide', 5, { range: 20 })], lookingAt(0)).holders).toEqual(['wide'])
  })

  it('fills every turn and no more', () => {
    const lamps = [lamp('a', 4), lamp('b', 1), lamp('c', 2), lamp('d', 3)]
    expect(settled(2, lamps, lookingAt(0)).holders).toEqual(['b', 'c'])
    expect(settled(4, lamps.slice(0, 1), lookingAt(0)).holders).toEqual(['a'])
    expect(settled(0, lamps, lookingAt(0)).holders).toEqual([])
  })

  it('never gives a turn to a light that does not reach the view, nor to one that gives no light', () => {
    // The view ends at x = 10.
    expect(settled(1, [lamp('out', 21, { intensity: 1000 }), lamp('in', 9, { intensity: 1 })], lookingAt(0)).holders).toEqual(['in'])
    expect(settled(1, [lamp('out', 21, { intensity: 1000 })], lookingAt(0)).holders).toEqual([])
    expect(settled(1, [lamp('dark', 0, { intensity: 0 })], lookingAt(0)).holders).toEqual([])
  })

  it('keeps the order of the scene between equal lights, every time', () => {
    const lamps = [lamp('right', 3), lamp('left', -3)]
    for (let run = 0; run < 3; run += 1) expect(settled(1, lamps, lookingAt(0)).holders).toEqual(['right'])
    expect(settled(1, [...lamps].reverse(), lookingAt(0)).holders).toEqual(['left'])
  })
})

describe('a camera on a border', () => {
  it('leaves the turn where it is while it sways between two lights', () => {
    const lamps = [lamp('a', -4), lamp('b', 4)]
    const turns = settled(1, lamps, lookingAt(-1))
    for (let step = 0; step < 200; step += 1) {
      turns.step(lamps, lookingAt(step % 2 === 0 ? 1 : -1))
      expect(turns.holders).toEqual(['a'])
      expect(turns.weight('a')).toBe(1)
    }
  })

  it('leaves the turn where it is while a light sways in and out of the view', () => {
    const lamps = [lamp('edge', 20)]
    const turns = settled(1, lamps, lookingAt(0.5))
    for (let step = 0; step < 200; step += 1) {
      turns.step(lamps, lookingAt(step % 2 === 0 ? -0.5 : 0.5))
      expect(turns.weight('edge')).toBe(1)
    }
    turns.step(lamps, lookingAt(-3))
    expect(turns.weight('edge')).toBeLessThan(1)
  })

  it('does not go back on a change either: the new light keeps the turn it won while the old one fades', () => {
    const lamps = [lamp('a', -4), lamp('b', 4)]
    const turns = settled(1, lamps, lookingAt(-4))
    // Just past the margin, and just short of it, in turn.
    for (let step = 0; step < SHADOW_FADE_STEPS * 2; step += 1) turns.step(lamps, lookingAt(step % 2 === 0 ? 4 : 0))
    expect(turns.holders).toEqual(['b'])
    expect(turns.weight('b')).toBe(1)
  })
})

describe('the fade', () => {
  const lamps = [lamp('a', -4), lamp('b', 4)]

  it('brings the next shadow in only when the last one is gone, a step at a time', () => {
    const turns = settled(1, lamps, lookingAt(-4))
    const seen: [number, number][] = []
    for (let step = 0; step < SHADOW_FADE_STEPS * 2; step += 1) {
      turns.step(lamps, lookingAt(4))
      expect(turns.holders).toHaveLength(1)
      seen.push([turns.weight('a'), turns.weight('b')])
    }
    const leaving = seen.slice(0, SHADOW_FADE_STEPS)
    const coming = seen.slice(SHADOW_FADE_STEPS)
    expect(leaving).toEqual(leaving.map((_, step) => [1 - (step + 1) / SHADOW_FADE_STEPS, 0].map((weight) => expect.closeTo(weight, 9) as number)))
    expect(coming).toEqual(coming.map((_, step) => [0, (step + 1) / SHADOW_FADE_STEPS].map((weight) => expect.closeTo(weight, 9) as number)))
  })

  it('comes back from where it was when the camera returns before the end', () => {
    const turns = settled(1, lamps, lookingAt(-4))
    for (let step = 0; step < 5; step += 1) turns.step(lamps, lookingAt(4))
    turns.step(lamps, lookingAt(-4))
    expect(turns.weight('a')).toBeCloseTo(8 / SHADOW_FADE_STEPS, 9)
    expect(turns.weight('b')).toBe(0)
  })

  it('never shows more shadows than the limit while several change at once', () => {
    const row = Array.from({ length: 8 }, (_, index) => lamp(`lamp ${index}`, index * 4, { range: 6 }))
    const turns = settled(2, row, lookingAt(0))
    for (let step = 0; step < 300; step += 1) {
      turns.step(row, lookingAt((step * 0.7) % 28))
      expect(turns.holders.length).toBeLessThanOrEqual(2)
    }
  })

  it('frees the turn at once when its light is gone or no longer casts', () => {
    const turns = settled(1, lamps, lookingAt(-4))
    turns.step(lamps.slice(1), lookingAt(-4))
    expect(turns.holders).toEqual(['b'])
    turns.release('b')
    expect(turns.holders).toEqual([])
  })
})
