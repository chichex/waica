// Entities and components: transforms, the component registry and the Component Update Schedule.
export { applyTransformJson, applyWorldTransformJson, authoredTransform } from '../entity-transform.js'
export type { FullTransformJson, PositionJson, TransformJson } from '../entity-transform.js'
export { Entity, type EntityAttachOptions, type LocalTransform } from '../entity.js'
export { boneMatches, type BoneTreeNode } from '../bone-path.js'
export { isMirrored } from '../entity-mirror.js'
export { childLocalMatrix, childWorldMatrix, swapsChildAxes, type ChildFrame } from '../child-frame.js'
export { COMPONENT_SPACES, Component } from '../component.js'
export { authoringDefaults } from '../authoring-defaults.js'
export type {
  BodyContact,
  ComponentClass,
  ComponentSpace,
  ContactNormal,
  ListItemSpec,
  ParamSpec,
  SolidContact,
} from '../component.js'
export { collectModuleComponents, mergeRegistryComponents } from '../component-registry.js'
export type { ComponentModule } from '../component-registry.js'
export { resolveComponentUpdateSchedule } from '../component-update-schedule.js'
export type {
  ComponentUpdateCycleIssue,
  ComponentUpdateRegistry,
  ComponentUpdateScheduleIssue,
  ComponentUpdateScheduleResult,
  DuplicateComponentUpdateIssue,
  InvalidComponentUpdateConstraintIssue,
  InvalidComponentUpdateSchedule,
  InvalidUpdateConstraintReason,
  ValidComponentUpdateSchedule,
} from '../component-update-schedule.js'
