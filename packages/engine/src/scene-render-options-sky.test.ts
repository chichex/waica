// `render.lighting.sky` (issue #481): its defaults, its ranges and what `validate_project` reports of it.
import { describe, expect, it } from 'vitest'
import { resolveSky, sceneRenderIssues, type SceneSky } from './scene-render-options.js'

const FACES = ['px.png', 'nx.png', 'py.png', 'ny.png', 'pz.png', 'nz.png']
const NIGHT: SceneSky = { image: 'night.png', faces: null, rotation: 30, intensity: 2 }

describe('resolveSky', () => {
  it('is null for a scene that declares none, or whose block is no object', () => {
    for (const none of [undefined, null, true, 'night.png', FACES]) expect(resolveSky(none)).toBeNull()
  })

  it('comes from an image or from six faces, not turned and as bright as they are', () => {
    expect(resolveSky({ image: 'night.png' })).toEqual({ image: 'night.png', faces: null, rotation: 0, intensity: 1 })
    expect(resolveSky({ faces: FACES })).toEqual({ image: null, faces: FACES, rotation: 0, intensity: 1 })
    expect(resolveSky({ image: 'night.png', faces: FACES })).toEqual({ image: 'night.png', faces: null, rotation: 0, intensity: 1 })
  })

  it('has no picture without an image, or with a cube map that is not whole', () => {
    for (const picture of [{}, { image: '' }, { image: 7 }, { faces: [] }, { faces: FACES.slice(1) }, { faces: [...FACES, 'extra.png'] }, { faces: ['', ...FACES.slice(1)] }, { faces: { px: 'px.png' } }]) {
      expect(resolveSky(picture)).toEqual({ image: null, faces: null, rotation: 0, intensity: 1 })
    }
  })

  it('clamps the intensity, takes any turn, and reads neither from what is no number', () => {
    expect(resolveSky({ image: 'night.png', intensity: 9, rotation: 725 })).toMatchObject({ intensity: 4, rotation: 725 })
    expect(resolveSky({ image: 'night.png', intensity: -1, rotation: -90 })).toMatchObject({ intensity: 0, rotation: -90 })
    expect(resolveSky({ image: 'night.png', intensity: '2', rotation: Number.NaN })).toMatchObject({ intensity: 1, rotation: 0 })
  })

  it('over a current one changes only what it is given, and one picture takes the place of the other', () => {
    expect(resolveSky({ rotation: 5 }, NIGHT)).toEqual({ ...NIGHT, rotation: 5 })
    expect(resolveSky({ image: '', faces: ['px.png'], intensity: Number.NaN }, NIGHT)).toEqual(NIGHT)
    const cube = resolveSky({ faces: FACES }, NIGHT)
    expect(cube).toEqual({ image: null, faces: FACES, rotation: 30, intensity: 2 })
    expect(resolveSky({ image: 'day.png' }, cube)).toEqual({ ...NIGHT, image: 'day.png' })
  })
})

/** What is reported of this sky, as `field: message` without the field's name repeated. */
const reported = (sky: unknown): Record<string, string> =>
  Object.fromEntries(sceneRenderIssues({ lighting: { sky } }).map(({ field, message }) => [field, message.replace(`${field} `, '')]))

describe('sceneRenderIssues: render.lighting.sky', () => {
  it.each([
    { image: 'night.png' }, { faces: FACES }, { image: 'night.png', rotation: -400.5, intensity: 0 }, { faces: FACES, rotation: 90, intensity: 4 },
  ])('accepts %j', (sky) => {
    expect(reported(sky)).toEqual({})
  })

  it('names a sky with two pictures or none, and a block that is not an object', () => {
    const either = 'takes either an equirectangular image or the six faces of a cube map; got'
    expect(reported({ image: 'night.png', faces: FACES })).toEqual({ 'render.lighting.sky': `${either} both.` })
    expect(reported({ rotation: 10 })).toEqual({ 'render.lighting.sky': `${either} neither.` })
    expect(reported('night.png')).toEqual({ 'render.lighting.sky': 'must be an object; got "night.png".' })
  })

  it.each([
    { faces: FACES.slice(1), got: '5' }, { faces: [...FACES, 'extra.png'], got: '7' }, { faces: 'px.png', got: '"px.png"' }, { faces: { px: 'px.png' }, got: '[object Object]' },
  ])('names faces that are not a list of six: $got', ({ faces, got }) => {
    expect(reported({ faces })).toEqual({ 'render.lighting.sky.faces': `must be a list of six images, in the order +x, -x, +y, -y, +z, -z; got ${got}.` })
  })

  it('names each image that is no path, by its place among the faces', () => {
    expect(reported({ image: '' })).toEqual({ 'render.lighting.sky.image': 'must be the path of an image; got "".' })
    expect(reported({ faces: ['px.png', '', 'py.png', 'ny.png', 7, 'nz.png'] })).toEqual({
      'render.lighting.sky.faces[1]': 'must be the path of an image; got "".',
      'render.lighting.sky.faces[4]': 'must be the path of an image; got 7.',
    })
  })

  it('names an intensity out of its range and a rotation that is no number', () => {
    expect(reported({ image: 'night.png', intensity: 4.5, rotation: '90' })).toEqual({
      'render.lighting.sky.intensity': 'must be a number from 0 to 4; got 4.5.',
      'render.lighting.sky.rotation': 'must be a number of degrees; got "90".',
    })
  })
})
