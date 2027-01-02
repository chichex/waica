import { MODEL_COLLIDER_SHAPES } from '../components/collider.js'
import type { Entity } from '../entity.js'
import { colliderProblem, createBody, rigidBodyProblem, type BodyParts, type BodyRecord } from './body-sync.js'
import { modelShapeSource, type ModelShapeGap } from './model-shape.js'
import type { RapierModule, RapierWorld } from './rapier-module.js'

/** What building a body gave: the body, why a Collider that takes its Model's shape has none, and what to warn about. */
export interface BodyBuild {
  readonly record?: BodyRecord
  readonly gap?: ModelShapeGap
  readonly warning?: string
}

type Parts = Omit<BodyParts, 'geometry'>

export const noBody = (entity: Entity, reason: string): string => `Collider on "${entity.name}" creates no body: ${reason}.`

/** The body of an entity's components, put in `world`; none for params Rapier cannot take or a Model's shape it cannot have. */
export function buildBody(R: RapierModule, world: RapierWorld, parts: Parts): BodyBuild {
  const { entity, collider, rigid, platform } = parts
  const problem = colliderProblem(collider)
  if (problem !== null) return { warning: noBody(entity, problem) }
  const bodyProblem = rigid ? rigidBodyProblem(rigid) : null
  if (bodyProblem !== null) return { warning: `RigidBody on "${entity.name}" creates no body: ${bodyProblem}.` }
  if (platform && collider.shape === 'mesh') return { warning: noBody(entity, 'a MovingPlatform needs a convex Collider, not a mesh') }
  if (MODEL_COLLIDER_SHAPES.includes(collider.shape)) return buildFromModel(R, world, parts)
  return { record: createBody(R, world, { ...parts, geometry: null }) }
}

/** A body from the triangles of the Model beside its Collider, or why it cannot be. */
function buildFromModel(R: RapierModule, world: RapierWorld, parts: Parts): BodyBuild {
  const { entity, collider } = parts
  const source = modelShapeSource(collider)
  if (source.state !== 'ready') return leftOut(entity, source)
  try {
    return { record: createBody(R, world, { ...parts, geometry: source.geometry, translationOnly: source.translationOnly }) }
  } catch (error: unknown) {
    const why = error instanceof Error ? error.message : String(error)
    return leftOut(entity, { state: 'refused', reason: `Rapier cannot make a ${collider.shape} of the file of its Model: ${why}` })
  }
}

/** A gap that is for good is said at once; one that is `unpaired` is said when a step begins. */
function leftOut(entity: Entity, gap: ModelShapeGap): BodyBuild {
  return gap.state === 'refused' ? { gap, warning: noBody(entity, gap.reason) } : { gap }
}
