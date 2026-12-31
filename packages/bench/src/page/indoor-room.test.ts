import { describe, expect, it } from 'vitest'
import { ROOM_REGISTRY, ROOM_SCENE } from '../../indoor-room/src/room.ts'
import { indoorRoom } from './indoor-room.ts'
import { modelTriangles, propsOfAll as propsIn, readModel } from './test-scene-triangles.ts'

const PROJECT = new URL('../../indoor-room/', import.meta.url)
const propsOfAll = (type: string) => propsIn(ROOM_SCENE, type)

describe('the indoor reference scene (issue #435)', () => {
  it('draws about 225,000 triangles, from the glbs it repeats', () => {
    const total = modelTriangles(propsOfAll('Model'), (src) => readModel(src, PROJECT))

    expect(total).toBeGreaterThan(225_000 * 0.95)
    expect(total).toBeLessThan(225_000 * 1.05)
  })

  it('is lit by four warm PointLights with shadows and nothing else', () => {
    const lights = propsOfAll('PointLight')

    expect(lights).toHaveLength(4)
    for (const light of lights) expect(light).toMatchObject({ color: '#ffb060', castShadows: true })
    expect([...propsOfAll('Sun'), ...propsOfAll('SpotLight')]).toEqual([])
    // No limit of lights with shadows: `--shadow-lights` sets one live, so the room stays comparable with every measurement of #432.
    expect(ROOM_SCENE.render?.shadows).toEqual({ quality: 'medium', maxDistance: 40 })
  })

  it('has one animated character, seen by a fixed camera', () => {
    expect(propsOfAll('Animator')).toEqual([{ initialClip: 'Idle' }])
    expect(ROOM_SCENE.camera?.kind).toBe('perspective')
    expect(ROOM_SCENE.camera?.follow).toBeUndefined()
  })
})

describe('the indoor-room scenario', () => {
  it("measures the Project's own scene and registry, for the shadow workloads' frames", () => {
    const plan = indoorRoom()

    expect(plan.scene).toBe(ROOM_SCENE)
    expect(plan.registry).toBe(ROOM_REGISTRY)
    expect(plan).toMatchObject({ warmupFrames: 5, steps: 60 })
    expect(plan.perStep).toBeUndefined()
  })

  it('preloads the URL of every model it draws, each once', () => {
    const { preload } = indoorRoom()
    const sources = new Set(propsOfAll('Model').flatMap(({ src }) => (typeof src === 'string' ? [src] : [])))

    expect(preload).toHaveLength(sources.size)
    for (const src of sources) {
      const url = ROOM_REGISTRY.resolveAsset?.(src)
      // An unknown uri comes back as it went in: nothing would serve it.
      expect(url, src).not.toBe(src)
      expect(preload, src).toContain(url)
    }
  })
})
