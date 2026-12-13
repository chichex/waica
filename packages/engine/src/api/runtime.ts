// The Runtime Bridge and the Runtime Snapshot it reads.
export {
  RUNTIME_BRIDGE_CAPABILITIES,
  RUNTIME_BRIDGE_PROTOCOL_VERSION,
  RUNTIME_BRIDGE_SYMBOL,
  RuntimeBridgeOperationError,
} from '../runtime-bridge.js'
export type {
  RuntimeBridge,
  RuntimeBridgeActivation,
  RuntimeBridgeFailure,
  RuntimeControlRequest,
  RuntimeControlResult,
  RuntimeMetadata,
  RuntimeMode,
} from '../runtime-bridge.js'
export type { RuntimeSnapshotView } from '../runtime-view-snapshot.js'
export { RUNTIME_PROJECTION_LIMITS } from '../runtime-inspection.js'
export type {
  RuntimeSnapshotLight, RuntimeSnapshotLightShadows, RuntimeSnapshotLighting,
  RuntimeSnapshotPointLight, RuntimeSnapshotSpotLight, RuntimeSnapshotSun, RuntimeSnapshotPost,
} from '../runtime-lighting-snapshot.js'
export type { RuntimeSnapshotBody, RuntimeSnapshotPhysics } from '../runtime-physics-snapshot.js'
export type {
  ProjectedValue,
  ProjectionIssue,
  ProjectionMarker,
  ProjectionMarkerKind,
  RuntimeComponentSnapshot,
  RuntimeEntitySnapshot,
  RuntimeSnapshot,
  RuntimeSnapshotAudio,
  RuntimeSnapshotCamera,
  RuntimeSnapshotFilters,
  RuntimeSnapshotTime,
  RuntimeSnapshotUi,
  RuntimeTransformSnapshot,
} from '../runtime-inspection.js'
