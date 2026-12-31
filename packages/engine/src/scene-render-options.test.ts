import { describe, expect, it } from 'vitest'
import {
  AMBIENT_OCCLUSION_DEFAULTS, BLOOM_DEFAULTS, resolveAmbientLight, resolveEnvironmentLight, resolvePostEffects, sceneRenderIssues,
} from './scene-render-options.js'

describe('resolveAmbientLight (CA-2)', () => {
  it('is full white light when the scene declares none', () => {
    expect(resolveAmbientLight(undefined)).toEqual({ color: '#ffffff', intensity: 1 })
    expect(resolveAmbientLight({})).toEqual({ color: '#ffffff', intensity: 1 })
    expect(resolveAmbientLight({ ambient: {} })).toEqual({ color: '#ffffff', intensity: 1 })
  })

  it('keeps a declared color and intensity, lower-casing the color', () => {
    expect(resolveAmbientLight({ ambient: { color: '#2030A0', intensity: 0.25 } })).toEqual({
      color: '#2030a0',
      intensity: 0.25,
    })
  })

  it('clamps an out-of-range intensity and drops an unreadable color at runtime (inference 11)', () => {
    expect(resolveAmbientLight({ ambient: { intensity: 4 } }).intensity).toBe(1)
    expect(resolveAmbientLight({ ambient: { intensity: -1 } }).intensity).toBe(0)
    expect(resolveAmbientLight({ ambient: { color: 'dark', intensity: Number.NaN } })).toEqual({
      color: '#ffffff',
      intensity: 1,
    })
  })
})

describe('resolveEnvironmentLight (issue #447)', () => {
  it('is null for a scene that declares none', () => {
    expect(resolveEnvironmentLight(undefined)).toBeNull()
    expect(resolveEnvironmentLight({ ambient: { intensity: 0.5 } })).toBeNull()
  })

  it('is the neutral one at intensity 1 for an empty block, or one whose image is empty or no text', () => {
    const unreadable: Record<string, unknown> = { environment: { image: 7 } }
    for (const json of [{ environment: {} }, { environment: { image: '' } }, unreadable]) {
      expect(resolveEnvironmentLight(json)).toEqual({ image: null, intensity: 1 })
    }
  })

  it('keeps its image, clamps its intensity to 0..4 and takes an unreadable one as 1', () => {
    const intensityOf = (intensity: number): number | undefined => resolveEnvironmentLight({ environment: { intensity } })?.intensity
    expect(resolveEnvironmentLight({ environment: { image: 'src/art/sky.png', intensity: 2 } })).toEqual({ image: 'src/art/sky.png', intensity: 2 })
    expect([9, -1, Number.NaN].map(intensityOf)).toEqual([4, 0, 1])
  })
})

describe('sceneRenderIssues: render.lighting.environment (issue #447)', () => {
  it('accepts an empty block, no image and the ends of its range', () => {
    expect(sceneRenderIssues({ lighting: { environment: {} } })).toEqual([])
    expect(sceneRenderIssues({ lighting: { environment: { image: '', intensity: 0 } } })).toEqual([])
    expect(sceneRenderIssues({ lighting: { environment: { image: 'src/art/sky.png', intensity: 4 } } })).toEqual([])
  })

  it('names each invalid field, and a block that is not an object', () => {
    expect(sceneRenderIssues({ lighting: { environment: { image: 7, intensity: 4.5 } } })).toEqual([
      { field: 'render.lighting.environment.image', message: 'render.lighting.environment.image must be the path of an image; got 7.' },
      { field: 'render.lighting.environment.intensity', message: 'render.lighting.environment.intensity must be a number from 0 to 4; got 4.5.' },
    ])
    expect(sceneRenderIssues({ lighting: { environment: 'src/art/sky.png' } })).toEqual([
      { field: 'render.lighting.environment', message: 'render.lighting.environment must be an object; got "src/art/sky.png".' },
    ])
  })
})

/** The Post Effects of a scene that declares none. */
const OFF = { vignette: null, colorGrade: null, hdr: false, bloom: null, ambientOcclusion: null, exposure: 1, gamma: 1 }

describe('resolvePostEffects (CA-2, CA-11)', () => {
  it('turns every Post Effect off when the scene declares none', () => {
    expect(resolvePostEffects(undefined)).toEqual(OFF)
    expect(resolvePostEffects({})).toEqual(OFF)
  })

  it('keeps a vignette and fills a color grade’s absent fields with neutral values', () => {
    expect(resolvePostEffects({ vignette: { intensity: 0.6, radius: 0.4 }, colorGrade: { contrast: 1.2 } })).toEqual({
      ...OFF,
      vignette: { intensity: 0.6, radius: 0.4 },
      colorGrade: { tint: '#ffffff', contrast: 1.2, saturation: 1 },
    })
  })

  it('clamps out-of-range values at runtime', () => {
    expect(resolvePostEffects({
      vignette: { intensity: 2, radius: -1 },
      colorGrade: { tint: '#FF8800', contrast: 5, saturation: -2 },
    })).toEqual({
      ...OFF,
      vignette: { intensity: 1, radius: 0 },
      colorGrade: { tint: '#ff8800', contrast: 2, saturation: 0 },
    })
  })

  it('keeps a declared hdr, exposure and gamma (issue #434)', () => {
    expect(resolvePostEffects({ hdr: true, exposure: 2, gamma: 0.5 })).toEqual({ ...OFF, hdr: true, exposure: 2, gamma: 0.5 })
  })

  it('clamps an out-of-range exposure and gamma, and takes an unreadable one as neutral (issue #434)', () => {
    expect(resolvePostEffects({ exposure: 20, gamma: 9 })).toEqual({ ...OFF, exposure: 8, gamma: 4 })
    expect(resolvePostEffects({ exposure: -1, gamma: -1 })).toEqual({ ...OFF, exposure: 0, gamma: 0 })
    expect(resolvePostEffects({ exposure: Number.NaN, gamma: Number.POSITIVE_INFINITY })).toEqual(OFF)
  })

  it('turns hdr on only for true: a string "true" from scene JSON does not (issue #434)', () => {
    const json: Record<string, unknown> = { hdr: 'true' }
    expect(resolvePostEffects(json)).toEqual(OFF)
  })
})

describe('resolvePostEffects: bloom (issue #442)', () => {
  const bloomOf = (bloom: unknown): unknown => {
    const json: Record<string, unknown> = { bloom }
    return resolvePostEffects(json).bloom
  }

  it('fills the fields a block leaves out with the defaults', () => {
    expect(BLOOM_DEFAULTS).toEqual({ intensity: 0.5, radius: 0.5, threshold: 1 })
    expect(bloomOf({})).toEqual(BLOOM_DEFAULTS)
    expect(bloomOf({ intensity: 2 })).toEqual({ ...BLOOM_DEFAULTS, intensity: 2 })
  })

  it('clamps out-of-range values, the threshold only below 0', () => {
    expect(bloomOf({ intensity: 5, radius: 1.5, threshold: -1 })).toEqual({ intensity: 4, radius: 1, threshold: 0 })
    expect(bloomOf({ intensity: -5, radius: -1, threshold: 900 })).toEqual({ intensity: 0, radius: 0, threshold: 900 })
  })

  it('takes an unreadable field as its default, and a block that is no object as none', () => {
    expect(bloomOf({ intensity: '2', radius: Number.NaN, threshold: Number.POSITIVE_INFINITY })).toEqual(BLOOM_DEFAULTS)
    expect(bloomOf(true)).toBeNull()
  })
})

describe('resolvePostEffects: ambient occlusion (issue #451)', () => {
  const occlusionOf = (ambientOcclusion: unknown): unknown => {
    const json: Record<string, unknown> = { ambientOcclusion }
    return resolvePostEffects(json).ambientOcclusion
  }

  it('fills the fields a block leaves out with the defaults', () => {
    expect(AMBIENT_OCCLUSION_DEFAULTS).toEqual({ intensity: 1, radius: 0.5 })
    expect(occlusionOf({})).toEqual(AMBIENT_OCCLUSION_DEFAULTS)
    expect(occlusionOf({ radius: 2 })).toEqual({ intensity: 1, radius: 2 })
  })

  it('clamps out-of-range values', () => {
    expect(occlusionOf({ intensity: 3, radius: 11 })).toEqual({ intensity: 2, radius: 10 })
    expect(occlusionOf({ intensity: -1, radius: -1 })).toEqual({ intensity: 0, radius: 0 })
  })

  it('takes an unreadable field as its default, and a block that is no object as none', () => {
    expect(occlusionOf({ intensity: '2', radius: Number.NaN })).toEqual(AMBIENT_OCCLUSION_DEFAULTS)
    expect(occlusionOf(true)).toBeNull()
  })
})

describe('depth of field (issue #507)', () => {
  it('leaves the block absent by default and resolves following and fixed focus', () => {
    expect(resolvePostEffects(undefined)).not.toHaveProperty('depthOfField')
    expect(resolvePostEffects({ depthOfField: {} }).depthOfField).toEqual({ focusDistance: null, maxRadius: 6 })
    const depthOfField = { focusDistance: 7, maxRadius: 0 }
    expect(resolvePostEffects({ depthOfField }).depthOfField).toEqual(depthOfField)
  })

  it('names each invalid field without coercing JSON objects', () => {
    const depthOfField = { focusDistance: { toString: null }, maxRadius: 13 }
    expect(sceneRenderIssues({ post: { depthOfField } }).map(({ field }) => field)).toEqual([
      'render.post.depthOfField.focusDistance', 'render.post.depthOfField.maxRadius',
    ])
    expect(sceneRenderIssues({ post: { depthOfField: [] } })).toMatchObject([{ field: 'render.post.depthOfField' }])
    expect(resolvePostEffects({ depthOfField: { focusDistance: Infinity } })).not.toHaveProperty('depthOfField')
  })
})

describe('sceneRenderIssues (CA-2, inference 12)', () => {
  it('finds nothing wrong with an absent, empty or in-range render block', () => {
    expect(sceneRenderIssues(undefined)).toEqual([])
    expect(sceneRenderIssues({ sort: 'y' })).toEqual([])
    expect(sceneRenderIssues({
      lighting: { ambient: { color: '#102030', intensity: 0 } },
      post: { vignette: { intensity: 1, radius: 0 }, colorGrade: { tint: '#ffffff', contrast: 2, saturation: 0 } },
    })).toEqual([])
  })

  it('names each out-of-range field with its allowed range', () => {
    const issues = sceneRenderIssues({
      lighting: { ambient: { color: 'orange', intensity: 1.5 } },
      post: {
        vignette: { intensity: -0.1, radius: 2 },
        colorGrade: { tint: '#12345', contrast: 3, saturation: 'x' },
      },
    })
    expect(issues).toEqual([
      { field: 'render.lighting.ambient.color', message: 'render.lighting.ambient.color must be a #rrggbb color; got "orange".' },
      { field: 'render.lighting.ambient.intensity', message: 'render.lighting.ambient.intensity must be a number from 0 to 1; got 1.5.' },
      { field: 'render.post.vignette.intensity', message: 'render.post.vignette.intensity must be a number from 0 to 1; got -0.1.' },
      { field: 'render.post.vignette.radius', message: 'render.post.vignette.radius must be a number from 0 to 1; got 2.' },
      { field: 'render.post.colorGrade.tint', message: 'render.post.colorGrade.tint must be a #rrggbb color; got "#12345".' },
      { field: 'render.post.colorGrade.contrast', message: 'render.post.colorGrade.contrast must be a number from 0 to 2; got 3.' },
      { field: 'render.post.colorGrade.saturation', message: 'render.post.colorGrade.saturation must be a number from 0 to 2; got "x".' },
    ])
  })

  it('requires both vignette fields and rejects a block that is not an object', () => {
    expect(sceneRenderIssues({ post: { vignette: { intensity: 0.5 } } })).toEqual([
      { field: 'render.post.vignette.radius', message: 'render.post.vignette.radius must be a number from 0 to 1; got undefined.' },
    ])
    expect(sceneRenderIssues({ lighting: 3 })).toEqual([
      { field: 'render.lighting', message: 'render.lighting must be an object; got 3.' },
    ])
  })
})

describe('sceneRenderIssues: hdr, exposure and gamma (issue #434)', () => {
  it('accepts in-range values, the ends of each range included', () => {
    expect(sceneRenderIssues({ post: { hdr: true, exposure: 0, gamma: 4 } })).toEqual([])
    expect(sceneRenderIssues({ post: { hdr: false, exposure: 8, gamma: 0 } })).toEqual([])
  })

  it('names each invalid field, with no color grade declared', () => {
    expect(sceneRenderIssues({ post: { hdr: 'true', exposure: 9, gamma: '2' } })).toEqual([
      { field: 'render.post.hdr', message: 'render.post.hdr must be true or false; got "true".' },
      { field: 'render.post.exposure', message: 'render.post.exposure must be a number from 0 to 8; got 9.' },
      { field: 'render.post.gamma', message: 'render.post.gamma must be a number from 0 to 4; got "2".' },
    ])
  })
})

describe('sceneRenderIssues: bloom (issue #442)', () => {
  it('accepts absent fields, the ends of each range and any threshold from 0', () => {
    expect(sceneRenderIssues({ post: { hdr: true, bloom: {} } })).toEqual([])
    expect(sceneRenderIssues({ post: { hdr: true, bloom: { intensity: 0, radius: 1, threshold: 0 } } })).toEqual([])
    expect(sceneRenderIssues({ post: { hdr: true, bloom: { intensity: 4, radius: 0, threshold: 900 } } })).toEqual([])
  })

  it('names each invalid field and a block that is not an object', () => {
    expect(sceneRenderIssues({ post: { hdr: true, bloom: { intensity: 5, radius: '1', threshold: -1 } } })).toEqual([
      { field: 'render.post.bloom.intensity', message: 'render.post.bloom.intensity must be a number from 0 to 4; got 5.' },
      { field: 'render.post.bloom.radius', message: 'render.post.bloom.radius must be a number from 0 to 1; got "1".' },
      { field: 'render.post.bloom.threshold', message: 'render.post.bloom.threshold must be a number of 0 or more; got -1.' },
    ])
    expect(sceneRenderIssues({ post: { hdr: true, bloom: true } })).toEqual([
      { field: 'render.post.bloom', message: 'render.post.bloom must be an object; got true.' },
    ])
  })
})

describe('sceneRenderIssues: ambient occlusion (issue #451)', () => {
  it('accepts an empty block, one field alone and the ends of each range', () => {
    expect(sceneRenderIssues({ post: { ambientOcclusion: {} } })).toEqual([])
    expect(sceneRenderIssues({ post: { ambientOcclusion: { radius: 1 } } })).toEqual([])
    expect(sceneRenderIssues({ post: { ambientOcclusion: { intensity: 0, radius: 10 } } })).toEqual([])
    expect(sceneRenderIssues({ post: { ambientOcclusion: { intensity: 2, radius: 0 } } })).toEqual([])
  })

  it('names each invalid field and a block that is not an object', () => {
    expect(sceneRenderIssues({ post: { ambientOcclusion: { intensity: 3, radius: '1' } } })).toEqual([
      { field: 'render.post.ambientOcclusion.intensity', message: 'render.post.ambientOcclusion.intensity must be a number from 0 to 2; got 3.' },
      { field: 'render.post.ambientOcclusion.radius', message: 'render.post.ambientOcclusion.radius must be a number from 0 to 10; got "1".' },
    ])
    expect(sceneRenderIssues({ post: { ambientOcclusion: true } })).toEqual([
      { field: 'render.post.ambientOcclusion', message: 'render.post.ambientOcclusion must be an object; got true.' },
    ])
  })
})

describe('sceneRenderIssues: render.pixelPerfect (ADR 0040)', () => {
  it('accepts true, false or nothing', () => {
    expect(sceneRenderIssues({ pixelPerfect: true })).toEqual([])
    expect(sceneRenderIssues({ pixelPerfect: false })).toEqual([])
    expect(sceneRenderIssues({ sort: 'y' })).toEqual([])
  })

  it('reports anything else, naming the field and what it takes', () => {
    expect(sceneRenderIssues({ pixelPerfect: 'true' })).toEqual([
      { field: 'render.pixelPerfect', message: 'render.pixelPerfect must be true or false; got "true".' },
    ])
    expect(sceneRenderIssues({ pixelPerfect: 1 })).toEqual([
      { field: 'render.pixelPerfect', message: 'render.pixelPerfect must be true or false; got 1.' },
    ])
  })
})
