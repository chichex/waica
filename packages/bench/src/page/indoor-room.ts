import { ROOM_REGISTRY, ROOM_SCENE } from '../../indoor-room/src/room.ts'
import { SHADOW_MEASURED_FRAMES, SHADOW_WARMUP_FRAMES } from '../shadow-workload.ts'
import type { ScenarioPlan } from './scenarios.ts'

/** The URL of every glb the room's Models draw, each once. */
function modelUrls(): string[] {
  const sources = ROOM_SCENE.entities
    .flatMap((entity) => entity.components ?? [])
    .flatMap(({ type, props }) => (type === 'Model' && typeof props?.src === 'string' ? [props.src] : []))
  return [...new Set(sources)].map((src) => ROOM_REGISTRY.resolveAsset?.(src) ?? src)
}

/**
 * Issue #435: the indoor reference scene of #432, the Project in
 * packages/bench/indoor-room as it is: about 225,000 triangles, four warm
 * PointLights with shadows, wood and metal props and one animated Knight,
 * from a fixed camera. Its frames are the shadow workloads' (five render-only
 * ones, then 60 Simulation Steps).
 */
export function indoorRoom(): ScenarioPlan {
  return {
    scene: ROOM_SCENE,
    registry: ROOM_REGISTRY,
    preload: modelUrls(),
    steps: SHADOW_MEASURED_FRAMES,
    warmupFrames: SHADOW_WARMUP_FRAMES,
  }
}
