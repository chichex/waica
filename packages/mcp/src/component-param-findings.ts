import type { SceneComponentJson, SceneSpace } from '@waica/engine'
import { checkpointParamFindings } from './checkpoint-param-validation.js'
import { collisionCategoryFindings } from './collision-category-validation.js'
import { objectRecord } from './component-metadata.js'
import { lightParamFindings } from './light-param-validation.js'
import { checkSkinnedCopies, modelCopiesFindings } from './model-copies-validation.js'
import { checkModelShapeIgnored } from './model-reference-validation.js'
import { modelVersionsFindings } from './model-versions-validation.js'
import { modelMatteFindings } from './model-matte-validation.js'
import { modelWindFindings } from './model-wind-validation.js'
import { movingPlatformParamFindings } from './moving-platform-param-validation.js'
import { characterMotorParamFindings, colliderParamFindings, rigidBodyParamFindings } from './physics-param-validation.js'
import { sunParamFindings } from './sun-param-validation.js'
import { shadowParamFindings } from './shadow-param-validation.js'
import { platformerMotorParamFindings, solidParamFindings } from './solid-param-validation.js'
import { spotParamFindings } from './spot-param-validation.js'
import { spawnerParamFindings } from './spawner-param-validation.js'
import { tilemapParamFindings } from './tilemap-param-validation.js'
import type { ValidationContext, ValidationFinding } from './validation-context.js'

type ParamFindings = (props: unknown, file: string, ref: string) => ValidationFinding[]

const modelParamFindings: ParamFindings = (...args) => [...modelCopiesFindings(...args), ...modelVersionsFindings(...args), ...modelWindFindings(...args), ...modelMatteFindings(...args)]

/** The specialized param checks by component type, for authored components and instance overrides alike, in report order. */
const PARAM_FINDINGS: ReadonlyMap<string, ParamFindings> = new Map([
  ['Collider', colliderParamFindings],
  ['RigidBody', rigidBodyParamFindings],
  ['CharacterMotor', characterMotorParamFindings],
  ['Checkpoint', checkpointParamFindings],
  ['Solid', solidParamFindings],
  ['PlatformerMotor', platformerMotorParamFindings],
  ['Tilemap', tilemapParamFindings],
  ['Spawner', spawnerParamFindings],
  ['Light', lightParamFindings],
  ['Sun', sunParamFindings],
  ['SpotLight', spotParamFindings],
  ['Model', modelParamFindings],
])

/**
 * Validates specialized authored component data at the scene/prefab boundary,
 * including collision/physics, spawn offsets, spawners, moving platforms,
 * Tall Tiles, lighting/shadow parameters, a Model's copies, its
 * lighter versions, its wind and its ignored shape.
 */
export function checkComponentParams(
  component: SceneComponentJson,
  where: { file: string; ref: string; space?: SceneSpace },
  context: ValidationContext,
): void {
  const { file, ref } = where
  if (component.type === 'Hitbox') context.findings.push(...collisionCategoryFindings(component.props, file, ref))
  if (component.type === 'MovingPlatform') context.findings.push(...movingPlatformParamFindings(component.props, where))
  const specialized = PARAM_FINDINGS.get(component.type)
  if (specialized) context.findings.push(...specialized(component.props, file, ref))
  context.findings.push(...shadowParamFindings(component.type, component.props, where))
  checkModelShapeIgnored(component, where, context)
  checkSkinnedCopies(component, where, context)
}

/** Specialized instance overrides, including shadow options; prefab-owned values are reported at the prefab. */
export function overrideParamFindings(overrides: unknown, site: { file: string; ref: string; space: SceneSpace }) {
  const { file, ref } = site
  const byType = objectRecord(overrides)
  return [
    ...[...PARAM_FINDINGS].flatMap(([type, findings]) => findings(byType[type], file, ref)),
    ...movingPlatformParamFindings(byType.MovingPlatform, site),
    ...['Sun', 'PointLight', 'SpotLight', 'Model'].flatMap((type) => shadowParamFindings(type, byType[type], { file, ref })),
  ]
}
