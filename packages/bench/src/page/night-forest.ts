import { FOREST_REGISTRY, FOREST_SCENE } from '../../night-forest/src/forest.ts'
import type { ScenarioPlan } from './scenarios.ts'

/**
 * Issue #475: the outdoor reference scene of #432, the Project in
 * packages/bench/night-forest as it is: about 2.6 million triangles, a quarter of
 * them grass, a moon and eleven lanterns, and one animated Knight, from a fixed
 * camera. Its frames are few because each is slow without a GPU.
 */
export function nightForest(): ScenarioPlan {
  return {
    scene: FOREST_SCENE,
    registry: FOREST_REGISTRY,
    // The scene asks for every model as it loads, and the harness waits for them before it measures. The old tree's
    // blob: URL cannot be listed here: with no extension in it, preload() would take it for an image.
    preload: [],
    steps: 8,
    warmupFrames: 1,
  }
}
