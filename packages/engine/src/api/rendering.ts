// Drawing: the Render Backend, sprites, models, particles and tilemaps, draw order and projection.
export type { RenderBackend } from '../render-readiness.js'
export { isYSortBatchParticipant, isYSortParticipant, ySortZ } from '../render-sort.js'
export type { YSortBatchParticipant, YSortEntry, YSortParticipant } from '../render-sort.js'
export { projectIsometric, screenInputToLogical, unprojectIsometric } from '../projection.js'
export type { ProjectedPoint } from '../projection.js'
export { spritePlacement } from '../sprite-placement.js'
export type { SpritePlacement, SpritePlacementInput } from '../sprite-placement.js'
export { Sprite } from '../components/sprite.js'
export { Model } from '../components/model.js'
export type { ModelShape } from '../model-primitive.js'
// The copies of a Model (ADR 0078): the text of a scene file, both ways, and the list a game sets.
export { readModelCopies, writeModelCopies } from '../model-copies.js'
export type { CopyPlace, ModelCopiesRead, ModelCopy } from '../model-copies.js'
export type { ModelCopyCount } from '../model-copies-mesh.js'
// The lighter versions of a Model and its draw distance (ADR 0082), as a scene file holds them.
export { readDrawDistance, readLighterVersions } from '../model-versions.js'
export type { DrawDistanceRead, DrawnCopies, DrawnVersion, LighterVersion, LighterVersionsRead } from '../model-versions.js'
// The wind of a Model (ADR 0083), as a scene file holds it.
export { readModelMatte } from '../model-matte.js'
export { readModelWind } from '../model-wind.js'
export type { ModelWind, ModelWindRead } from '../model-wind.js'
export { EMISSIVE_LAYER, setEmissive } from '../render-layers.js'
// A flat surface that reflects what the game chooses (ADR 0091).
export { createReflection3d } from '../reflection-3d.js'
export type { Reflection3d } from '../reflection-3d.js'
export { ParticleEmitter } from '../components/particle-emitter.js'
export type { ParticleVector } from '../components/particle-emitter.js'
export { ParticleEmitter3D } from '../components/particle-emitter-3d.js'
export type {
  ParticleBlend,
  ParticleDestroyMode,
  ParticleOverflow,
  ParticleSpace,
} from '../components/particle-emitter-base.js'
export { Tilemap, tallTileHeights, tallTileProblems, type TallTile } from '../components/tilemap.js'
export { cellAt, cellBounds, cellIndex } from '../tilemap-grid.js'
export type {
  TilemapCell,
  TilemapCellBounds,
  TilemapGridSpec,
} from '../tilemap-grid.js'
