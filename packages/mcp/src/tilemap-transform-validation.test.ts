import { ARCHETYPE as ISOMETRIC } from '@waica/archetype-isometric/manifest'
import { ARCHETYPE as PLATFORMER } from '@waica/archetype-platformer/manifest'
import { ARCHETYPE as TOPDOWN } from '@waica/archetype-topdown/manifest'
import type { ArchetypeManifest, SceneEntityJson } from '@waica/engine'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, makeProject } from './test-helpers.js'
import { prefabTilemapTransformFindings, sceneTilemapTransformFindings } from './tilemap-transform-validation.js'
import { validateProject } from './validation.js'
import type { LooseSceneEntity } from './validation-context.js'

// Issue #386, ADR 0064: a Tilemap ignores its entity's scale and rotation, its
// parents' included, so validate_project warns where a scene or a prefab
// writes one that would reach a Tilemap.

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

type Finding = { severity: string; code: string; file: string; ref?: string; message: string }

const MAP = { type: 'Tilemap', props: { mapWidth: 2, mapHeight: 1, cells: [0, 0], solidTiles: [0] } }
const GROUND = JSON.stringify({ waicaPrefab: 1, type: 'tile', components: [MAP] })
const ISLAND = JSON.stringify({ waicaPrefab: 1, type: 'object', components: [], children: [{ name: 'Ground', position: [1, 0], components: [MAP] }] })
const RAFT = JSON.stringify({ waicaPrefab: 1, type: 'object', components: [], children: [{ name: 'Raft', rotation: [0, 0, 45] }, { name: 'Deck', parent: 'Raft', components: [MAP] }] })

const IGNORED = "the engine ignores a Tilemap's scale and rotation, its parents' included, and draws, collides, answers cell queries and blocks light on its grid, cellSize units a cell from its position. Set cellSize to resize its cells."

/** The `tilemap-transform-ignored` findings of a 2D project whose main scene holds `entities`, with the given prefabs. */
async function ignoredFindings(entities: unknown[], files: Record<string, string> = {}): Promise<Finding[]> {
  const scene = { waicaScene: 3, entities }
  const project = await makeProject({ 'src/scenes/main.scene.json': JSON.stringify(scene), ...files })
  roots.push(project)
  const { findings } = await validateProject(project)
  return findings.filter((finding) => finding.code === 'tilemap-transform-ignored').map(({ severity, code, file, ref, message }) => ({ severity, code, file, ref, message }))
}

describe('a Tilemap whose entity, or a parent, is scaled or turned (issue #386)', () => {
  it('passes at the identity, and on a scaled entity that has no Tilemap', async () => {
    expect(await ignoredFindings([
      { name: 'Plain', components: [MAP] },
      { name: 'Written', scale: [1, 1, 1], rotation: [0, 0, 0], components: [MAP] },
      { name: 'FullTurn', rotation: [0, 0, 360], components: [MAP] },
      { name: 'Crate', scale: [2, 2, 1] },
      { name: 'Under', parent: 'Plain', components: [MAP] },
    ])).toEqual([])
  })

  it('warns about its own scale or rotation, saying the engine ignores them', async () => {
    const findings = await ignoredFindings([
      { name: 'Big', scale: [2, 2, 1], components: [MAP] },
      { name: 'Turned', rotation: [0, 0, 90], components: [MAP] },
      { name: 'Mirrored', scale: [-1, 1, 1], rotation: [0, 0, 30], components: [MAP] },
    ])
    expect(findings).toEqual([
      { severity: 'warning', code: 'tilemap-transform-ignored', file: 'src/scenes/main.scene.json', ref: 'Big', message: `Entity "Big" has a Tilemap and scale [2, 2, 1]; ${IGNORED}` },
      { severity: 'warning', code: 'tilemap-transform-ignored', file: 'src/scenes/main.scene.json', ref: 'Turned', message: `Entity "Turned" has a Tilemap and rotation [0, 0, 90]; ${IGNORED}` },
      { severity: 'warning', code: 'tilemap-transform-ignored', file: 'src/scenes/main.scene.json', ref: 'Mirrored', message: `Entity "Mirrored" has a Tilemap and scale [-1, 1, 1] and rotation [0, 0, 30]; ${IGNORED}` },
    ])
  })

  it('warns about the transform of each entity it hangs under, and its own', async () => {
    const findings = await ignoredFindings([
      { name: 'World', rotation: [0, 0, 30] },
      { name: 'Island', parent: 'World' },
      { name: 'Shelf', parent: 'Island', scale: [2, 2, 1] },
      { name: 'Ground', parent: 'Shelf', scale: [0.5, 0.5, 1], components: [MAP] },
    ])
    expect(findings.map(({ ref, message }) => ({ ref, message }))).toEqual([{
      ref: 'Ground',
      message: `Entity "Ground" has a Tilemap and scale [0.5, 0.5, 1], and hangs under "Shelf", which has scale [2, 2, 1], and under "World", which has rotation [0, 0, 30]; ${IGNORED}`,
    }])
  })
})

describe('what the check reads of a scene entry (issue #386)', () => {
  it("names an unnamed entity by its index in the file's entities, past an entry that is not an object (#388 review)", async () => {
    const findings = await ignoredFindings([null, { scale: [2, 2, 1], components: [MAP] }])
    expect(findings.map(({ ref, message }) => ({ ref, message }))).toEqual([
      { ref: 'entity[1]', message: `Entity "entity[1]" has a Tilemap and scale [2, 2, 1]; ${IGNORED}` },
    ])
  })

  it('leaves a malformed transform to its invalid-entity-transform error', async () => {
    expect(await ignoredFindings([{ name: 'Odd', scale: [2, 2], rotation: 'none', components: [MAP] }])).toEqual([])
  })
})

describe('a Tilemap in a prefab, or in a prefab child (issue #386)', () => {
  it('reads a Tilemap from its prefab, and a prefab child holding one under a transformed instance', async () => {
    const findings = await ignoredFindings([
      { name: 'Floor', prefab: 'tiles/ground', scale: [3, 3, 1] },
      { name: 'Isle', prefab: 'objects/island', scale: [-1, 1, 1] },
      { name: 'Calm', prefab: 'objects/island' },
    ], { 'src/tiles/ground.tile.json': GROUND, 'src/objects/island.object.json': ISLAND })
    expect(findings.map(({ file, ref, message }) => ({ file, ref, message }))).toEqual([
      { file: 'src/scenes/main.scene.json', ref: 'Floor', message: `Entity "Floor" has a Tilemap and scale [3, 3, 1]; ${IGNORED}` },
      { file: 'src/scenes/main.scene.json', ref: 'Isle › Ground', message: `Entity "Isle"'s prefab child "Ground" has a Tilemap, and hangs under "Isle", which has scale [-1, 1, 1]; ${IGNORED}` },
    ])
  })

  it("warns in the prefab file about a child's own transform or the child it hangs under", async () => {
    const findings = await ignoredFindings([], { 'src/objects/raft.object.json': RAFT })
    expect(findings).toEqual([{
      severity: 'warning',
      code: 'tilemap-transform-ignored',
      file: 'src/objects/raft.object.json',
      ref: 'Deck',
      message: `Child "Deck" of prefab "objects/raft" has a Tilemap, and hangs under "Raft", which has rotation [0, 0, 45]; ${IGNORED}`,
    }])
  })
})

describe('the stock 2D archetypes (issue #386)', () => {
  /** Each of an archetype's scenes, demo, blank and extra, by a name for the failure message. */
  const scenesOf = (manifest: ArchetypeManifest): Array<[string, SceneEntityJson[]]> => [
    ['demo', manifest.scene.entities],
    ['blank', manifest.blankScene.entities],
    ...Object.entries(manifest.extraScenes ?? {}).map(([name, scene]): [string, SceneEntityJson[]] => [name, scene.entities]),
  ]

  it.each([PLATFORMER, TOPDOWN, ISOMETRIC])('scale and turn no Tilemap in $id, so no stock scene draws differently', (manifest) => {
    const prefabs = new Map(Object.entries(manifest.prefabs))
    const componentsOf = (entity: LooseSceneEntity) => [...(typeof entity.prefab === 'string' ? prefabs.get(entity.prefab)?.components ?? [] : []), ...(entity.components ?? [])]
    const findings = [
      ...scenesOf(manifest).flatMap(([name, entities]) => sceneTilemapTransformFindings(entities.map((entity, index) => ({ entity, index })), { file: name, prefabs, componentsOf })),
      ...[...prefabs].flatMap(([ref, prefab]) => prefabTilemapTransformFindings(prefab.children ?? [], ref, ref)),
    ]
    expect(findings).toEqual([])
  })

  it('holds Tilemaps in the isometric demo, so the check above reads some', () => {
    const prefabs = new Map(Object.entries(ISOMETRIC.prefabs))
    const tilemaps = ISOMETRIC.scene.entities.filter((entity) =>
      [...(typeof entity.prefab === 'string' ? prefabs.get(entity.prefab)?.components ?? [] : []), ...(entity.components ?? [])].some((component) => component.type === 'Tilemap'))
    expect(tilemaps.length).toBeGreaterThan(0)
  })
})
