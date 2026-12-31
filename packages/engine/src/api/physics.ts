// 3D physics: Colliders, RigidBodies, the scene's gravity and the Rapier seam (ADR 0028).
export { Collider, COLLIDER_SHAPES, MODEL_COLLIDER_SHAPES } from '../components/collider.js'
export type { ColliderShape } from '../components/collider.js'
export { RigidBody, RIGID_BODY_TYPES } from '../components/rigid-body.js'
export type { BodyVector, RigidBodyType } from '../components/rigid-body.js'
export { DEFAULT_GRAVITY, resolveSceneSimulation, sceneSimulationIssues } from '../scene-simulation.js'
export type { ResolvedSceneSimulation, SceneSimulationJson } from '../scene-simulation.js'
export type { PhysicsBackend, RapierModule } from '../physics-3d/rapier-module.js'
