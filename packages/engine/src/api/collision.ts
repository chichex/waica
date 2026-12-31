// 2D collisions: Solids, Hitboxes, collision shapes and the Spatial Query in 2D and 3D.
export { Solid } from '../components/solid.js'
export { Hitbox } from '../components/hitbox.js'
export { DynamicBody } from '../components/dynamic-body.js'
export { aabbOverlap } from '../aabb.js'
export { bodyLayout, collisionBody, mirroredLayout, type BodyComponent, type BodyLayout } from '../collision-body.js'
export { resolveSolidAxis, type CollisionAxis, type SolidAxisOptions } from '../solid-axis.js'
export { registerPlatformMotion, type PlatformPosition, type PlatformStep } from '../physics-3d/platform-move.js'
export { isSolidRiderProvider, moveSolid, type SolidRiderProvider } from '../solid-move.js'
export { slopeRise, snapToSolidGround, solidsUnderfoot, walkSolidSlopes } from '../solid-slope.js'
export type { SolidBodyOptions, SolidSnapOptions, SolidWalkOptions } from '../solid-slope.js'
export { solidFooting, solidsOverlapping, type SolidFooting } from '../solid-footing.js'
export { isSolidSource, nearSolids, sceneSolids, SOLID_SOURCE_SYMBOL } from '../scene-solids.js'
export type { SolidSource } from '../scene-solids.js'
export {
  COLLISION_SHAPES,
  DEFAULT_COLLISION_POLYGON,
  collisionBounds,
  collisionOverlap,
  collisionVertices,
  resolveCollisionPoints,
} from '../collision-shape.js'
export type {
  CollisionBody,
  CollisionBounds,
  CollisionPoint,
  CollisionShape,
} from '../collision-shape.js'
export type {
  EntityWith,
  NearestQueryContext,
  NearestSpatialQueryFilter,
  RayHit,
  SpatialQuery,
  SpatialQueryFilter,
} from '../spatial-query.js'
export type { CastVolume3d, Point3d, QueryColliders3d, QueryVolume3d, RayHit3d } from '../spatial-query-3d.js'
