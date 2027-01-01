import { RigidBody, ragdollConfig, ragdollSizeValid, resolveRagdoll, type SceneComponentJson } from '@waica/engine'
import { propsOf } from './physics-param-validation.js'
import { add, type ValidationContext } from './validation-context.js'

interface RagdollSite {
  readonly file: string
  readonly ref: string
  readonly template?: boolean
  readonly scale?: unknown
}

/** A prefab can leave a sibling (or one of its props) to be supplied by a scene instance. */
function compositionProblem(components: readonly SceneComponentJson[]): string | null {
  const types = new Set(components.map(({ type }) => type))
  const model = propsOf(components, 'Model')
  const rigid = propsOf(components, 'RigidBody')
  if (!types.has('Animator') || typeof model.src !== 'string' || !model.src) return 'needs an Animator and a Model with a src'
  if (model.copies !== undefined && model.copies !== '') return 'needs a mounted rig, not Model copies'
  if (!types.has('Collider') || propsOf(components, 'Collider').sensor === true || rigid.type !== 'kinematic' || types.has('MovingPlatform')) {
    return 'needs a solid Collider and a kinematic RigidBody, without MovingPlatform'
  }
  return null
}

function authoredScale(scale: unknown): number {
  if (!Array.isArray(scale) || scale.length !== 3) return 1
  const values: readonly unknown[] = scale
  const [x, y, z] = values
  return typeof x === 'number' && typeof y === 'number' && typeof z === 'number' ? Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) : 1
}

function configProblem(components: readonly SceneComponentJson[], scale: number, context: ValidationContext): string | null {
  const { bones, preset } = propsOf(components, 'Ragdoll')
  const rigid = propsOf(components, 'RigidBody')
  const config = ragdollConfig({ bones, preset, mass: Object.hasOwn(rigid, 'mass') ? rigid.mass : defaultMass })
  if ('problem' in config) return config.problem
  const invalid = config.bones.find(({ radius, height }) => !ragdollSizeValid(radius * scale, height * scale))
  if (invalid) return `bone "${invalid.bone}" has invalid capsule dimensions after scaling`
  const { src } = propsOf(components, 'Model')
  const joints = typeof src === 'string' ? context.modelJoints.get(src) : undefined
  if (!joints) return `cannot read the mounted skeleton of Model "${typeof src === 'string' ? src : ''}"`
  const resolved = resolveRagdoll(config.bones, joints)
  return 'problem' in resolved ? resolved.problem : null
}

const defaultMass = new RigidBody().mass

export function validateRagdoll(components: readonly SceneComponentJson[], site: RagdollSite, context: ValidationContext): void {
  if (!components.some(({ type }) => type === 'Ragdoll')) return
  const composition = compositionProblem(components)
  if (site.template && composition) return
  const problem = composition ?? configProblem(components, authoredScale(site.scale), context)
  if (problem) add(context, 'error', 'invalid-ragdoll', `Ragdoll on "${site.ref}" ${problem}.`, site.file, site.ref)
}
