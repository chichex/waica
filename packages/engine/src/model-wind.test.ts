import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { LiveWind, readModelWind, riseIn, WIND_DIRECTION } from './model-wind.js'

describe('reading the wind of a Model (issue #490)', () => {
  it('has a default for each field left out, which is no wind', () => {
    expect(readModelWind({})).toEqual({ wind: 0, windSpeed: 0.5, windMaterials: [], problems: [] })
  })

  it('takes what a scene file holds', () => {
    const wind = { wind: 0.25, windSpeed: 0, windMaterials: ['leaves', ''] }
    expect(readModelWind(wind)).toEqual({ ...wind, problems: [] })
  })

  it.each([
    ['wind must be a number of 0 or more; got -1', { wind: -1 }],
    ['wind must be a number of 0 or more; got "0.3"', { wind: '0.3' }],
    ['wind must be a number of 0 or more; got null', { wind: null }],
    ['wind must be a number of 0 or more; got NaN', { wind: Number.NaN }],
    ['windSpeed must be a number of 0 or more; got Infinity', { windSpeed: Infinity }],
    ['windSpeed must be a number of 0 or more; got object', { windSpeed: [1] }],
    ['windMaterials must be a list of names; got "leaves"', { windMaterials: 'leaves' }],
    ['windMaterials must have only names; entry 2 is 7', { windMaterials: ['leaves', 7] }],
  ])('gives a field its default and says why: %s', (problem, field) => {
    expect(readModelWind(field)).toEqual({ wind: 0, windSpeed: 0.5, windMaterials: [], problems: [problem] })
  })

  it('keeps the fields that can be read beside one that cannot', () => {
    expect(readModelWind({ wind: 0.2, windSpeed: -1, windMaterials: ['grass'] })).toMatchObject({ wind: 0.2, windSpeed: 0.5, windMaterials: ['grass'] })
    expect(readModelWind({ wind: 'a', windSpeed: 'b', windMaterials: 'c' }).problems).toHaveLength(3)
  })
})

describe('the wind of a live Model (issue #490)', () => {
  it('goes and comes back as many times a second as it says, by the clock it is given', () => {
    let now = 0
    const wind = new LiveWind(() => now)
    wind.windSpeed = 2
    const turns = [0, 0.125, 0.25, 0.5, 1000.125].map((seconds) => {
      now = seconds
      return wind.turn / (2 * Math.PI)
    })
    expect(turns).toEqual([0, 0.25, 0.5, 0, 0.25])
  })

  it('blows along the ground, by one unit', () => {
    expect([WIND_DIRECTION.length(), WIND_DIRECTION.y]).toEqual([1, 0])
  })
})

describe('how high a vertex is in its Model (issue #490)', () => {
  const heightOf = (rise: THREE.Vector4, point: [number, number, number]): number => rise.dot(new THREE.Vector4(...point, 1))
  const bounds = new THREE.Box3(new THREE.Vector3(-1, 2, -1), new THREE.Vector3(1, 6, 1))

  it('goes from 0 at the base of the Model to 1 at its top', () => {
    const rise = riseIn(bounds, new THREE.Matrix4())
    expect([2, 4, 6].map((y) => heightOf(rise, [0.7, y, -0.3]))).toEqual([0, 0.5, 1])
  })

  it('counts where the mesh stands in the Model, lifted, turned and scaled', () => {
    const lying = new THREE.Matrix4().compose(new THREE.Vector3(0, 3, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), new THREE.Vector3(0.5, 0.5, 0.5))
    const rise = riseIn(bounds, lying)
    // Its own z is what points up.
    expect(heightOf(rise, [5, 9, -2])).toBeCloseTo(0, 12)
    expect(heightOf(rise, [5, 9, 6])).toBeCloseTo(1, 12)
  })

  it.each([
    ['a plane lying on the ground, whatever the sine of a right angle leaves', new THREE.Box3(new THREE.Vector3(-0.5, -3e-17, -0.5), new THREE.Vector3(0.5, 3e-17, 0.5))],
    ['a file with nothing to measure', new THREE.Box3()],
    ['one whose vertices are not numbers', new THREE.Box3(new THREE.Vector3(NaN, 0, 0), new THREE.Vector3(NaN, 1, 1))],
  ])('is 0 everywhere in what has no height: %s', (_, flat) => {
    expect(riseIn(flat, new THREE.Matrix4()).toArray()).toEqual([0, 0, 0, 0])
  })
})
