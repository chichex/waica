import { ARCHETYPE as ISOMETRIC } from '@waica/archetype-isometric/manifest'
import { ARCHETYPE as PLATFORMER } from '@waica/archetype-platformer/manifest'
import { ARCHETYPE as TOPDOWN } from '@waica/archetype-topdown/manifest'
import { resolveCollisionPoints, type ArchetypeManifest, type SceneComponentJson, type SceneEntityJson } from '@waica/engine'
import { describe, expect, it } from 'vitest'

// Issue #378, ADR 0062: a 2D body's x offset and polygon mirror with its
// entity. No stock body changes for it: every one an entity can turn with, or
// that a demo places with a negative x scale, reads the same either way.

const BODIES = new Set(['Hitbox', 'Solid', 'DynamicBody'])

/** Whether a body reads the same mirrored: centered on its entity, its polygon symmetric across it. */
function readsTheSameMirrored({ props = {} }: SceneComponentJson): boolean {
  if (typeof props['offsetX'] === 'number' && props['offsetX'] !== 0) return false
  if (props['shape'] !== 'polygon') return true
  const points = resolveCollisionPoints(props['points'])
  const key = ([x, y]: readonly [number, number]): string => `${x},${y}`
  const keys = new Set(points.map(key))
  return points.every(([x, y]) => keys.has(key([-x, y])))
}

/** Each prefab's and each prefab child's components, by where they come from. */
function prefabComponents(manifest: ArchetypeManifest): Array<[string, SceneComponentJson[]]> {
  return Object.entries(manifest.prefabs).flatMap(([ref, prefab]) => [
    [ref, prefab.components],
    ...(prefab.children ?? []).map((child): [string, SceneComponentJson[]] => [`${ref} > ${child.name}`, child.components ?? []]),
  ])
}

/** Every entity of the archetype's demo, extra and blank scenes. */
function sceneEntities(manifest: ArchetypeManifest): SceneEntityJson[] {
  const scenes = [manifest.scene, manifest.blankScene, ...Object.values(manifest.extraScenes ?? {})]
  return scenes.flatMap((scene) => scene.entities)
}

/** Where a body that a mirror changes is declared: a prefab ref or a scene entity's name. */
function bodiesAMirrorChanges(manifest: ArchetypeManifest): string[] {
  const sources: Array<[string, SceneComponentJson[]]> = [
    ...prefabComponents(manifest),
    ...sceneEntities(manifest).map((entity): [string, SceneComponentJson[]] => [entity.name, entity.components ?? []]),
  ]
  return sources.flatMap(([where, components]) =>
    components.filter((component) => BODIES.has(component.type) && !readsTheSameMirrored(component)).map((component) => `${where} ${component.type}`),
  )
}

describe('the stock 2D archetypes under mirrored bodies (issue #378)', () => {
  it.each([
    ['platformer', PLATFORMER, ['tiles/ramp Solid']],
    ['topdown', TOPDOWN, []],
    ['isometric', ISOMETRIC, []],
  ] as const)('%s: only bodies on entities that never turn read differently mirrored', (_id, manifest, asymmetric) => {
    expect(bodiesAMirrorChanges(manifest)).toEqual(asymmetric)
  })

  it('the platformer ramp never turns: a tile with nothing that flips it, never placed mirrored or under a parent', () => {
    expect(PLATFORMER.prefabs['tiles/ramp']?.components.map(({ type }) => type)).toEqual(['Sprite', 'Solid'])
    const ramps = sceneEntities(PLATFORMER).filter((entity) => entity.prefab === 'tiles/ramp')
    expect(ramps.length).toBeGreaterThan(0)
    expect(ramps.filter((ramp) => (ramp.scale?.[0] ?? 1) < 0 || ramp.parent !== undefined)).toEqual([])
  })

  it.each([
    ['platformer', PLATFORMER, ['objects/turret']],
    ['topdown', TOPDOWN, []],
    ['isometric', ISOMETRIC, []],
  ] as const)('%s: what a demo places mirrored is centered, so it collides where it did', (_id, manifest, placedMirrored) => {
    const mirrored = sceneEntities(manifest).filter((entity) => (entity.scale?.[0] ?? 1) < 0)
    expect(mirrored.map((entity) => entity.prefab ?? entity.name)).toEqual(placedMirrored)
    for (const entity of mirrored) {
      const components = [...(entity.prefab ? (manifest.prefabs[entity.prefab]?.components ?? []) : []), ...(entity.components ?? [])]
      expect(components.filter((component) => BODIES.has(component.type)).every(readsTheSameMirrored), entity.name).toBe(true)
    }
  })
})
