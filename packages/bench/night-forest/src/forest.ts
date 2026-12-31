// The night forest as a Project hands it to a Game (issue #475): its scene and
// the registry that scene loads with. main.ts plays them and the benchmark
// measures them (packages/bench/src/page/night-forest.ts): one definition of the forest.
import { ARCHETYPE } from '@waica/archetype-third-person'
import type { SceneJson, SceneRegistry } from '@waica/engine'
import { OLD_TREE_FULL, oldTreeGlb } from '../../src/forest-art.ts'

const sceneFiles = import.meta.glob<SceneJson>('./scenes/*.scene.json', { eager: true, import: 'default' })
const mainScene = sceneFiles['./scenes/main.scene.json']
if (!mainScene) throw new Error('night-forest: src/scenes/main.scene.json is missing')

export const FOREST_SCENE: SceneJson = mainScene

const artFiles = import.meta.glob<string>('./art/*.{glb,png}', { eager: true, query: '?url', import: 'default' })
/** A Model's src and the sky's image store the project path: './art/rock.glb' -> 'src/art/rock.glb'. */
const artUrls: Record<string, string> = Object.fromEntries(
  Object.entries(artFiles).map(([path, url]) => [`src/${path.slice('./'.length)}`, url]),
)

const OLD_TREE = 'src/art/old-tree.glb'
let fullOldTreeUrl: string | undefined

/** The old tree at full detail, which is too heavy to commit: built when the scene first asks for it, and kept as long as the page. */
function fullOldTree(): string {
  fullOldTreeUrl ??= URL.createObjectURL(new Blob([oldTreeGlb(OLD_TREE_FULL)], { type: 'model/gltf-binary' }))
  return fullOldTreeUrl
}

/** The archetype's components, the forest's own art, with the full old tree in place of its light file, and the archetype's `waica:tp-*` pieces. */
export const FOREST_REGISTRY: SceneRegistry = {
  components: ARCHETYPE.registry.components,
  resolveAsset: (uri) => (uri === OLD_TREE ? fullOldTree() : (artUrls[uri] ?? ARCHETYPE.registry.resolveAsset?.(uri) ?? uri)),
}
