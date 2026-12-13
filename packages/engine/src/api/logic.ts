// Game logic: state machines, Roles and logic sets, and Archetype Manifests.
export { StateMachine, evaluateTrigger, nextTransition } from '../state/state-machine.js'
export type { StateJson, StateTransitionJson, TriggerEnv } from '../state/state-machine.js'
export {
  defineRole,
  defineStates,
  installArchetype,
  logicSet,
  registeredLogicSets,
  registeredRoles,
  resetRegistries,
  roleDefinition,
} from '../state/hooks.js'
export type {
  ArchetypeBundle,
  RoleDefinition,
  RoleGraph,
  StateContext,
  StateHooks,
  StateLogic,
} from '../state/hooks.js'
export type {
  ArchetypeArt,
  ArchetypeManifest,
  BrowserArchetypeManifest,
  EntityTemplate,
  SceneArchetypeNeeds,
} from '../archetype.js'
export { ARCHETYPE_FORMAT, archetypeManifestEntry, archetypeManifestProblems, isArchetypePackageName, sceneArchetypeNeeds } from '../archetype.js'
