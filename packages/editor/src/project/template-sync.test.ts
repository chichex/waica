// The editor template's prefabs, scene and UI pieces are a synced copy of the
// platformer archetype: scripts/sync-scene.mjs writes them, turning 'waica:'
// art uris into the project's src/art/ paths. This catches a copy nobody
// re-synced, like the examples' example-archetype-sync.test.ts (issue #337).
import { ARCHETYPE } from '@waica/archetype-platformer'
import type { ArchetypeManifest, PrefabJson, SceneJson } from '@waica/engine'
import { describe, expect, it } from 'vitest'

const sceneFiles = import.meta.glob<SceneJson>('../../template/src/scenes/*.scene.json', {
  eager: true,
  import: 'default',
})
const prefabFiles = import.meta.glob<PrefabJson>(
  [
    '../../template/src/characters/*.character.json',
    '../../template/src/objects/*.object.json',
    '../../template/src/tiles/*.tile.json',
  ],
  { eager: true, import: 'default' },
)
const uiFiles = import.meta.glob<string>('../../template/src/ui/*.html', {
  eager: true,
  query: '?raw',
  import: 'default',
})

// As the manifest contract, which allows extra scenes the platformer does not declare today.
const manifest: ArchetypeManifest = ARCHETYPE

/** Keys a globbed file as the archetype does: its path under template/src, up to the first dot. */
const byRef = <T>(files: Record<string, T>, folder: string): Record<string, T> =>
  Object.fromEntries(
    Object.entries(files).map(([path, file]) => {
      const relative = path.slice(path.indexOf(folder) + folder.length)
      return [relative.slice(0, relative.indexOf('.')), file]
    }),
  )

/** The archetype value as sync-scene writes it: every art uri replaced by its src/art path. */
function materialized(value: unknown): unknown {
  const paths = new Map(ARCHETYPE.art.map((art) => [art.uri, `src/art/${art.file}`]))
  return JSON.parse(
    JSON.stringify(value, (_key, entry: unknown) => (typeof entry === 'string' ? (paths.get(entry) ?? entry) : entry)),
  )
}

describe("the editor's project template is a synced copy of the platformer archetype", () => {
  it('ships the archetype scene exactly as the archetype declares it', () => {
    expect(byRef(sceneFiles, '/scenes/')).toEqual(materialized({ main: ARCHETYPE.scene, ...manifest.extraScenes }))
  })

  it('ships every archetype prefab exactly as the archetype declares it', () => {
    expect(byRef(prefabFiles, '/template/src/')).toEqual(materialized(ARCHETYPE.prefabs))
  })

  it('ships every archetype UI piece exactly as the archetype declares it', () => {
    expect(byRef(uiFiles, '/ui/')).toEqual(ARCHETYPE.registry.ui)
  })
})
