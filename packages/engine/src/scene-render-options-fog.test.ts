// `render.lighting.fog` (issue #476): its defaults, its ranges and what `validate_project` reports of it.
import { describe, expect, it } from 'vitest'
import { FOG_DEFAULTS, resolveFog, sceneRenderIssues, type SceneFog } from './scene-render-options.js'

const LINEAR: SceneFog = { kind: 'linear', color: '#102030', near: 5, far: 30 }

describe('resolveFog', () => {
  it('is null for a scene that declares none, or whose block is no object', () => {
    for (const none of [undefined, null, true, 'dark', []]) expect(resolveFog(none)).toBeNull()
  })

  it('is linear, from 20 to 100 and with the background color, for an empty block', () => {
    expect(resolveFog({})).toEqual({ kind: 'linear', color: null, near: 20, far: 100 })
  })

  it('is exponential with a density of 0.02 when only its kind says so', () => {
    expect(resolveFog({ kind: 'exponential' })).toEqual({ kind: 'exponential', color: null, density: 0.02 })
    expect(FOG_DEFAULTS).toEqual({ linear: { near: 20, far: 100 }, exponential: { density: 0.02 } })
  })

  it('keeps what is in range, with the color in lower case, and clamps the rest', () => {
    expect(resolveFog({ color: '#AABBCC', near: 0, far: 5000 })).toEqual({ kind: 'linear', color: '#aabbcc', near: 0, far: 5000 })
    expect(resolveFog({ near: -3, far: -1 })).toMatchObject({ near: 0, far: 0 })
    expect(resolveFog({ kind: 'exponential', density: 7 })).toMatchObject({ density: 1 })
    expect(resolveFog({ kind: 'exponential', density: -7 })).toMatchObject({ density: 0 })
  })

  it('takes what it cannot read as its default, an unknown kind as linear, and leaves out a number of the other kind', () => {
    expect(resolveFog({ kind: 'mist', color: 'dark', near: '5', far: Number.NaN, density: 0.5 })).toEqual({ kind: 'linear', color: null, near: 20, far: 100 })
  })

  it('over a current one changes only what it is given', () => {
    expect(resolveFog({ far: 60 }, LINEAR)).toEqual({ ...LINEAR, far: 60 })
    expect(resolveFog({ near: Number.NaN, color: 'dark', density: 1 }, LINEAR)).toEqual(LINEAR)
    expect(resolveFog({ color: null }, LINEAR)).toEqual({ ...LINEAR, color: null })
  })

  it('over a current one of the other kind keeps its color alone', () => {
    expect(resolveFog({ kind: 'exponential' }, LINEAR)).toEqual({ kind: 'exponential', color: '#102030', density: 0.02 })
  })
})

/** What is reported of this fog, as `field: message` without the field's name repeated. */
const reported = (fog: unknown): Record<string, string> =>
  Object.fromEntries(sceneRenderIssues({ lighting: { fog } }).map(({ field, message }) => [field, message.replace(`${field} `, '')]))

describe('sceneRenderIssues: render.lighting.fog', () => {
  it.each([
    {}, { near: 0, far: 0.5 }, { kind: 'linear', color: '#102030', near: 5, far: 9000 },
    { kind: 'exponential' }, { kind: 'exponential', density: 0 }, { kind: 'exponential', color: '#AABBCC', density: 1 },
  ])('accepts %j', (fog) => {
    expect(reported(fog)).toEqual({})
  })

  it('names each number out of its range, and a block that is not an object', () => {
    expect(reported({ near: -1, far: 'x' })).toEqual({
      'render.lighting.fog.near': 'must be a number of 0 or more; got -1.',
      'render.lighting.fog.far': 'must be a number of 0 or more; got "x".',
    })
    expect(reported({ kind: 'exponential', density: 1.5 })).toEqual({ 'render.lighting.fog.density': 'must be a number from 0 to 1; got 1.5.' })
    expect(reported(true)).toEqual({ 'render.lighting.fog': 'must be an object; got true.' })
  })

  it('names an unknown kind and an unreadable color', () => {
    expect(reported({ kind: 'mist', color: 'dark' })).toEqual({
      'render.lighting.fog.kind': "must be 'linear' or 'exponential'; got \"mist\".",
      'render.lighting.fog.color': 'must be a #rrggbb color; got "dark".',
    })
  })

  it('names the numbers that belong to the other kind of fog', () => {
    expect(reported({ density: 0.1 })).toEqual({ 'render.lighting.fog.density': "is for a fog of kind 'exponential'; this one is 'linear'." })
    expect(reported({ kind: 'exponential', near: 5, far: 30 })).toEqual({
      'render.lighting.fog.near': "is for a fog of kind 'linear'; this one is 'exponential'.",
      'render.lighting.fog.far': "is for a fog of kind 'linear'; this one is 'exponential'.",
    })
  })
})

describe('sceneRenderIssues: the reach of render.lighting.fog', () => {
  it.each([
    { fog: { near: 30, far: 30 }, got: 'far 30 and near 30' },
    { fog: { near: 150 }, got: 'far 100 (the default) and near 150' },
    { fog: { far: 10 }, got: 'far 10 and near 20 (the default)' },
  ])('reports a fog that is full before it starts, the defaults included: $fog', ({ fog, got }) => {
    expect(reported(fog)).toEqual({ 'render.lighting.fog.far': `must be greater than near; got ${got}.` })
  })

  it('reports it beside a density that does not belong there, and not over a distance already reported', () => {
    expect(reported({ near: 150, density: 0.1 })).toEqual({
      'render.lighting.fog.density': "is for a fog of kind 'exponential'; this one is 'linear'.",
      'render.lighting.fog.far': 'must be greater than near; got far 100 (the default) and near 150.',
    })
    expect(reported({ near: 150, far: -1 })).toEqual({ 'render.lighting.fog.far': 'must be a number of 0 or more; got -1.' })
  })
})
