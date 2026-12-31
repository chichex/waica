import { describe, expect, it } from 'vitest'
import { AnimatedSprite } from './components/animated-sprite.js'
import { DynamicBody } from './components/dynamic-body.js'
import { Hitbox } from './components/hitbox.js'
import { Light } from './components/light.js'
import { Model } from './components/model.js'
import { ParticleEmitter } from './components/particle-emitter.js'
import { ParticleEmitter3D } from './components/particle-emitter-3d.js'
import { PointLight } from './components/point-light.js'
import { Solid } from './components/solid.js'
import { Sprite } from './components/sprite.js'
import { Sun } from './components/sun.js'
import { Tilemap } from './components/tilemap.js'
import { COMPONENT_SPACES, Component, type ComponentSpace } from './component.js'
import { StateMachine } from './state/state-machine.js'
import {
  componentSpaceMismatch,
  componentSpaceOf,
  entityTransformIssues,
  resolveRenderPolicy,
  resolveSceneSpace,
  sceneSpaceIssues,
} from './scene-space.js'

const TWO_D_CLASSES = [Sprite, AnimatedSprite, Tilemap, Solid, DynamicBody, Hitbox, Light, ParticleEmitter]
const THREE_D_CLASSES = [Model, Sun, PointLight, ParticleEmitter3D]

describe('resolveSceneSpace (CA-1)', () => {
  it('is 2d unless the render block says 3d', () => {
    expect(resolveSceneSpace(undefined)).toBe('2d')
    expect(resolveSceneSpace({})).toBe('2d')
    expect(resolveSceneSpace({ space: '2d' })).toBe('2d')
    expect(resolveSceneSpace({ space: '3d' })).toBe('3d')
    expect(resolveSceneSpace({ space: 'isometric' })).toBe('2d')
    expect(resolveSceneSpace({ space: 3 })).toBe('2d')
  })
})

describe('sceneSpaceIssues (CA-13)', () => {
  const fields = (render: unknown, camera?: unknown): string[] => sceneSpaceIssues(render, camera).map((issue) => issue.field)

  it('accepts the 2d and 3d scenes the engine supports', () => {
    expect(fields(undefined, undefined)).toEqual([])
    expect(fields({ space: '2d' }, { zoom: 12 })).toEqual([])
    expect(fields({ space: '3d' }, { kind: 'perspective', fov: 50 })).toEqual([])
    expect(fields({ space: '3d' }, undefined)).toEqual([])
    expect(fields({ sort: 'y', projection: 'isometric', batch: false }, { kind: 'orthographic' })).toEqual([])
  })

  it('rejects a space outside 2d | 3d', () => {
    expect(fields({ space: '4d' })).toEqual(['render.space'])
    expect(fields({ space: 3 })).toEqual(['render.space'])
  })

  it('rejects a perspective camera in a 2d scene and an orthographic camera in a 3d one', () => {
    expect(fields({}, { kind: 'perspective' })).toEqual(['camera.kind'])
    expect(fields({ space: '2d' }, { kind: 'perspective' })).toEqual(['camera.kind'])
    expect(fields({ space: '3d' }, { zoom: 12 })).toEqual(['camera.kind'])
    expect(fields({ space: '3d' }, { kind: 'orthographic' })).toEqual(['camera.kind'])
  })

  it('rejects a camera kind that is neither', () => {
    expect(fields({}, { kind: 'fisheye' })).toEqual(['camera.kind'])
  })

  it('reports out-of-range perspective fields', () => {
    expect(fields({ space: '3d' }, { kind: 'perspective', fov: 0, near: -1, position: [1, 2] })).toEqual([
      'camera.position',
      'camera.fov',
      'camera.near',
    ])
  })

  it('rejects render.sort, render.projection and render.batch in a 3d scene (CA-14)', () => {
    expect(fields({ space: '3d', sort: 'y', projection: 'isometric', batch: false }, { kind: 'perspective' })).toEqual([
      'render.sort',
      'render.projection',
      'render.batch',
    ])
  })

  it('keeps render.post and render.lighting legal in 3d (inference 5)', () => {
    expect(fields({ space: '3d', post: { vignette: { intensity: 0.2, radius: 0.5 } }, lighting: { ambient: { intensity: 0.4 } } }, { kind: 'perspective' })).toEqual([])
  })
})

describe('render.post.hdr is a 3d option (issue #434)', () => {
  it('is rejected in a 2d scene, whatever its value, and legal in a 3d one', () => {
    const issue = { field: 'render.post.hdr', message: 'render.post.hdr is a 3D option and has no meaning in a 2d scene.' }
    expect(sceneSpaceIssues({ post: { hdr: true } }, undefined)).toEqual([issue])
    expect(sceneSpaceIssues({ space: '2d', post: { hdr: false } }, undefined)).toEqual([issue])
    expect(sceneSpaceIssues({ space: '3d', post: { hdr: true } }, { kind: 'perspective' })).toEqual([])
  })

  it('leaves exposure and gamma legal in both spaces', () => {
    expect(sceneSpaceIssues({ post: { exposure: 2, gamma: 1.5 } }, undefined)).toEqual([])
    expect(sceneSpaceIssues({ space: '3d', post: { exposure: 2, gamma: 1.5 } }, { kind: 'perspective' })).toEqual([])
  })
})

it.each(['environment', 'fog', 'sky'])('render.lighting.%s is a 3d option (issues #447, #476 and #481): rejected in a 2d scene and legal in a 3d one', (name) => {
  const field = `render.lighting.${name}`
  const issue = { field, message: `${field} is a 3D option and has no meaning in a 2d scene.` }
  expect(sceneSpaceIssues({ lighting: { [name]: {} } }, undefined)).toEqual([issue])
  expect(sceneSpaceIssues({ space: '3d', lighting: { [name]: {} } }, { kind: 'perspective' })).toEqual([])
})

describe('render.post.bloom is a 3d option that needs hdr (issue #442)', () => {
  it('is one issue in a 2d scene, beside the one of an hdr declared there', () => {
    const issue = { field: 'render.post.bloom', message: 'render.post.bloom is a 3D option and has no meaning in a 2d scene.' }
    expect(sceneSpaceIssues({ post: { bloom: {} } }, undefined)).toEqual([issue])
    const both = sceneSpaceIssues({ post: { hdr: true, bloom: {} } }, undefined)
    expect(both.map(({ field }) => field)).toEqual(['render.post.hdr', 'render.post.bloom'])
  })

  it('is one issue in a 3d scene without hdr: true, and legal with it', () => {
    const message = 'render.post.bloom needs render.post.hdr: true; without it there is no light above white to spread.'
    for (const post of [{ bloom: {} }, { hdr: false, bloom: { intensity: 1 } }]) {
      expect(sceneSpaceIssues({ space: '3d', post }, { kind: 'perspective' })).toEqual([{ field: 'render.post.bloom', message }])
    }
    expect(sceneSpaceIssues({ space: '3d', post: { hdr: true, bloom: {} } }, { kind: 'perspective' })).toEqual([])
  })
})

describe('render.post.ambientOcclusion is a 3d option (issue #451)', () => {
  it('is one issue in a 2d scene, and legal in a 3d one with or without hdr', () => {
    const message = 'render.post.ambientOcclusion is a 3D option and has no meaning in a 2d scene.'
    expect(sceneSpaceIssues({ post: { ambientOcclusion: {} } }, undefined)).toEqual([{ field: 'render.post.ambientOcclusion', message }])
    for (const post of [{ ambientOcclusion: {} }, { hdr: true, ambientOcclusion: { radius: 1 } }]) {
      expect(sceneSpaceIssues({ space: '3d', post }, { kind: 'perspective' })).toEqual([])
    }
  })
})

describe('render.pixelPerfect is a 2d option (ADR 0040)', () => {
  const fields = (render: unknown, camera?: unknown): string[] => sceneSpaceIssues(render, camera).map((issue) => issue.field)

  it('is rejected in a 3d scene and legal in a 2d one', () => {
    expect(fields({ space: '3d', pixelPerfect: true }, { kind: 'perspective' })).toEqual(['render.pixelPerfect'])
    expect(fields({ pixelPerfect: true }, {})).toEqual([])
  })

  it('is read only as true, and only in a 2d scene', () => {
    expect(resolveRenderPolicy({ pixelPerfect: true }).pixelPerfect).toBe(true)
    expect(resolveRenderPolicy({ pixelPerfect: 'true' }).pixelPerfect).toBe(false)
    expect(resolveRenderPolicy(undefined).pixelPerfect).toBe(false)
    expect(resolveRenderPolicy({ space: '3d', pixelPerfect: true }).pixelPerfect).toBe(false)
  })
})

describe('component space marker (CA-1)', () => {
  it('defaults to both when a component declares nothing', () => {
    expect(Component.space).toBeUndefined()
    expect(componentSpaceOf(Component)).toBe('both')
    expect(componentSpaceOf(StateMachine)).toBe('both')
  })

  it('marks the engine components with the space they belong to', () => {
    expect(TWO_D_CLASSES.map((Class) => [Class.componentName, componentSpaceOf(Class)])).toEqual([
      ['Sprite', '2d'],
      ['AnimatedSprite', '2d'],
      ['Tilemap', '2d'],
      ['Solid', '2d'],
      ['DynamicBody', '2d'],
      ['Hitbox', '2d'],
      ['Light', '2d'],
      ['ParticleEmitter', '2d'],
    ])
    expect(THREE_D_CLASSES.map((Class) => [Class.componentName, componentSpaceOf(Class)])).toEqual([
      ['Model', '3d'],
      ['Sun', '3d'],
      ['PointLight', '3d'],
      ['ParticleEmitter3D', '3d'],
    ])
  })

  it('flags 2D components in 3d and 3D components in 2d, and nothing else', () => {
    for (const Class of TWO_D_CLASSES) {
      expect(componentSpaceMismatch('3d', Class), Class.componentName).toBe(true)
      expect(componentSpaceMismatch('2d', Class), Class.componentName).toBe(false)
    }
    for (const Class of THREE_D_CLASSES) {
      expect(componentSpaceMismatch('2d', Class), Class.componentName).toBe(true)
      expect(componentSpaceMismatch('3d', Class), Class.componentName).toBe(false)
    }
    expect(componentSpaceMismatch('2d', StateMachine)).toBe(false)
    expect(componentSpaceMismatch('3d', StateMachine)).toBe(false)
  })

  it('lists the three values of the union once, for the protocol and the conformance checks', () => {
    expect(COMPONENT_SPACES).toEqual(['2d', '3d', 'both'])
  })
})

describe('component space marker on project-owned and derived classes (CA-1)', () => {
  it('reads the marker of any class, including a project-owned one, and treats an unknown class as neutral', () => {
    class ProjectOnly2d extends Component {
      static override space: ComponentSpace = '2d'
    }
    class ProjectBoth extends Component {
      static override space = 'both' as const
    }
    expect(componentSpaceMismatch('3d', ProjectOnly2d)).toBe(true)
    expect(componentSpaceMismatch('2d', ProjectOnly2d)).toBe(false)
    expect(componentSpaceMismatch('3d', ProjectBoth)).toBe(false)
    expect(componentSpaceMismatch('2d', ProjectBoth)).toBe(false)
    expect(componentSpaceMismatch('3d', undefined)).toBe(false)
    expect(componentSpaceMismatch('2d', undefined)).toBe(false)
  })

  it('lets a subclass declare another space over a base marked with the wide type, and inherit it otherwise', () => {
    class Flat extends Component {
      static override space: ComponentSpace = '2d'
    }
    class Anywhere extends Flat {
      static override space: ComponentSpace = 'both'
    }
    class StillFlat extends Flat {}
    expect(componentSpaceOf(Anywhere)).toBe('both')
    expect(componentSpaceOf(StillFlat)).toBe('2d')
    expect(componentSpaceMismatch('3d', Anywhere)).toBe(false)
    expect(componentSpaceMismatch('3d', StillFlat)).toBe(true)
  })
})

describe('entityTransformIssues (CA-13)', () => {
  const fields = (entity: unknown): string[] => entityTransformIssues(entity).map((issue) => issue.field)

  it('accepts a position of 2 or 3 numbers and a rotation and scale of 3', () => {
    expect(fields({ name: 'A' })).toEqual([])
    expect(fields({ name: 'A', position: [1, 2] })).toEqual([])
    expect(fields({ name: 'A', position: [1, 2, 3], rotation: [0, 90, 0], scale: [1, 2, 1] })).toEqual([])
  })

  it.each([[[1]], [[1, 2, 3, 4]], [[1, Number.NaN]], ['0,0'], [[1, '2']]])('rejects position %j', (position) => {
    expect(fields({ name: 'A', position })).toEqual(['position'])
  })

  it.each([[[1, 2]], [[1, 2, 3, 4]], [[1, 2, Number.POSITIVE_INFINITY]], [7]])('rejects rotation and scale %j', (value) => {
    expect(fields({ name: 'A', rotation: value, scale: value })).toEqual(['rotation', 'scale'])
  })
})
