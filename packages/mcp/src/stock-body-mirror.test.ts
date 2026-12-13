import { ARCHETYPE as ISOMETRIC } from '@waica/archetype-isometric/manifest'
import { ARCHETYPE as PLATFORMER } from '@waica/archetype-platformer/manifest'
import { ARCHETYPE as TOPDOWN } from '@waica/archetype-topdown/manifest'
import { mirroredLayout, resolveCollisionPoints, type ArchetypeManifest, type BodyLayout, type SceneComponentJson, type SceneEntityJson } from '@waica/engine'
import { describe, expect, it } from 'vitest'

// Issue #378, ADR 0062: a 2D body mirrors with its entity the way its art
// does, along the screen's x axis; in an isometric scene that swaps the
// logical axes. Only the isometric orc's Hitbox changes for it: every other
// body an entity can turn with, or that a demo places with a negative x
// scale, reads the same either way.

const BODIES = new Set(['Hitbox', 'Solid', 'DynamicBody'])

type Projection = 'isometric' | null

const projectionOf = (manifest: ArchetypeManifest): Projection => manifest.scene.render?.projection ?? null

/** A body's layout as its scene data writes it. */
function layoutOf({ props = {} }: SceneComponentJson): BodyLayout {
  const number = (key: string, fallback: number): number => {
    const value = props[key]
    return typeof value === 'number' ? value : fallback
  }
  const shape = props['shape'] === 'polygon' || props['shape'] === 'circle' ? props['shape'] : 'rectangle'
  return { offsetX: number('offsetX', 0), offsetY: number('offsetY', 0), width: number('width', 1), height: number('height', 1), shape, points: props['points'] }
}

/** Whether a body reads the same mirrored: the same offsets and size, and its polygon the same set of points. */
function readsTheSameMirrored(component: SceneComponentJson, projection: Projection): boolean {
  const layout = layoutOf(component)
  const mirrored = mirroredLayout(layout, projection)
  const outline = ({ shape, points }: BodyLayout): string =>
    shape === 'polygon' ? resolveCollisionPoints(points).map(([x, y]) => `${x},${y}`).sort().join(' ') : ''
  return (
    mirrored.offsetX === layout.offsetX &&
    mirrored.offsetY === layout.offsetY &&
    mirrored.width === layout.width &&
    mirrored.height === layout.height &&
    outline(mirrored) === outline(layout)
  )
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
  const projection = projectionOf(manifest)
  return sources.flatMap(([where, components]) =>
    components
      .filter((component) => BODIES.has(component.type) && !readsTheSameMirrored(component, projection))
      .map((component) => `${where} ${component.type}`),
  )
}

describe('the stock 2D archetypes under mirrored bodies (issue #378)', () => {
  it.each([
    ['platformer', PLATFORMER, ['tiles/ramp Solid']],
    ['topdown', TOPDOWN, []],
    ['isometric', ISOMETRIC, ['characters/villager Solid', 'characters/orc Hitbox', 'objects/tree Solid', 'objects/rock Solid']],
  ] as const)('%s: the bodies a mirror changes', (_id, manifest, changed) => {
    expect(bodiesAMirrorChanges(manifest)).toEqual(changed)
  })

  it('isometric: of those, only the orc turns; its 0.8 by 0.7 Hitbox reads 0.7 by 0.8 while its art draws flipped', () => {
    // Centered boxes that are not square: an isometric mirror swaps their logical width and height.
    const types = (ref: string): string[] => (ISOMETRIC.prefabs[ref]?.components ?? []).map(({ type }) => type)
    // Nothing gives the villager a facing (no motor, Patrol or Chaser), so its clip never draws flipped.
    expect(types('characters/villager')).toEqual(['AnimatedSprite', 'StateMachine', 'Interactable', 'Dialogue', 'Solid'])
    expect(types('objects/tree')).toEqual(['Sprite', 'Solid'])
    expect(types('objects/rock')).toEqual(['Sprite', 'Solid'])
    const hitbox = ISOMETRIC.prefabs['characters/orc']?.components.find(({ type }) => type === 'Hitbox')
    expect(types('characters/orc')).toContain('Patrol')
    expect(mirroredLayout(layoutOf(hitbox ?? { type: 'Hitbox' }), 'isometric')).toMatchObject({ width: 0.7, height: 0.8, offsetX: 0, offsetY: 0 })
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
      const bodies = components.filter((component) => BODIES.has(component.type))
      expect(bodies.every((body) => readsTheSameMirrored(body, projectionOf(manifest))), entity.name).toBe(true)
    }
  })
})

// Issue #385, ADR 0063: a mirrored parent in an isometric scene swaps where
// its children stand. No stock isometric scene or prefab has a child, so no
// stock scene changes.
describe('the stock isometric archetype under the isometric child mirror (issue #385)', () => {
  it('has no child: no scene entity names a parent and no prefab holds children', () => {
    expect(sceneEntities(ISOMETRIC).filter((entity) => entity.parent !== undefined).map(({ name }) => name)).toEqual([])
    expect(Object.entries(ISOMETRIC.prefabs).filter(([, prefab]) => (prefab.children ?? []).length > 0).map(([ref]) => ref)).toEqual([])
  })
})
