import { describe, expect, it } from 'vitest'
import type { SceneEntityJson } from '@waica/engine'
import { FAR, solidMovers } from './solid-movers.ts'

const plan = (n: number) => solidMovers(n, 'tex', {})
const has = (entity: SceneEntityJson, type: string): boolean => (entity.components ?? []).some((component) => component.type === type)
const stillSolids = (n: number): SceneEntityJson[] =>
  plan(n).scene.entities.filter((entity) => has(entity, 'Solid') && !has(entity, 'BenchShuttle'))
const movers = (n: number): SceneEntityJson[] =>
  plan(n).scene.entities.filter((entity) => has(entity, 'DynamicBody') || has(entity, 'BenchShuttle'))

describe('solidMovers (issue #397)', () => {
  it.each([10, 500])('holds %i still Solids, all but the floor far from every mover', (n) => {
    const still = stillSolids(n)
    const far = still.filter((entity) => (entity.position?.[0] ?? 0) >= FAR && (entity.position?.[1] ?? 0) >= FAR)

    expect(still).toHaveLength(n)
    expect(far).toHaveLength(n - 1)
    expect(new Set(far.map((entity) => String(entity.position))).size).toBe(n - 1)
  })

  it('moves the same four bodies and two platforms whatever the number of still Solids', () => {
    expect(movers(10)).toEqual(movers(500))
    expect(movers(10).filter((entity) => has(entity, 'DynamicBody'))).toHaveLength(4)
    expect(movers(10).filter((entity) => has(entity, 'BenchShuttle'))).toHaveLength(2)
  })

  it('registers the components it adds and draws only its preloaded texture', () => {
    expect(Object.keys(plan(10).registry.components).sort()).toEqual(['BenchShuttle', 'BenchWalker', 'DynamicBody', 'Solid'])
    expect(plan(10).preload).toEqual(['tex'])
    expect(plan(10).steps).toBe(plan(500).steps)
  })
})
