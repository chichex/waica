import {
  RigidBody, THREE, entityTransformIssues, prefabChildHierarchy, ragdollBones, ragdollConfig, ragdollSizeValid,
  resolvePrefabChildren, resolveRagdoll, sceneHierarchy, sceneSpawnOrder,
  type PrefabJson, type RagdollBone, type RagdollJoint, type SceneComponentJson, type SceneHierarchy,
} from '@waica/engine'
import { componentList } from './component-validation.js'
import { propsOf } from './physics-param-validation.js'
import { add, type LooseSceneEntity, type ValidationContext } from './validation-context.js'

interface RagdollSite {
  readonly file: string
  readonly ref: string
  readonly scale?: THREE.Vector3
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
  return rigProblem(config.bones, joints)
}

/** Model joint lists belong to one validation run; only the name resolution is shared across instances. */
const rigProblems = new WeakMap<readonly RagdollJoint<number>[], Map<string, string | null>>()

function rigProblem(bones: readonly RagdollBone[], joints: readonly RagdollJoint<number>[]): string | null {
  // The same bones in another order are the same ragdoll on the rig.
  const key = JSON.stringify(bones.map(({ bone }) => bone).sort())
  const problems = rigProblems.get(joints) ?? new Map<string, string | null>()
  const cached = problems.get(key)
  if (cached !== undefined) return cached
  const resolved = resolveRagdoll(bones, joints)
  const problem = 'problem' in resolved ? resolved.problem : null
  problems.set(key, problem)
  rigProblems.set(joints, problems)
  return problem
}

const defaultMass = new RigidBody().mass

const hasRagdoll = (components: readonly SceneComponentJson[]): boolean => components.some(({ type }) => type === 'Ragdoll')

function reportProblem(problem: string, { file, ref }: RagdollSite, context: ValidationContext): void {
  add(context, 'error', 'invalid-ragdoll', `Ragdoll on "${ref}" ${problem}.`, file, ref)
}

/** Only intrinsic parameters are known before a prefab is placed and its overrides are applied. */
export function validateRagdollTemplate(components: readonly SceneComponentJson[], site: RagdollSite, context: ValidationContext): void {
  if (!hasRagdoll(components)) return
  const { bones, preset } = propsOf(components, 'Ragdoll')
  // An absent or empty list is the component's default: the instance may still bring the list or the preset.
  const unset = bones === undefined || (Array.isArray(bones) && bones.length === 0)
  if (unset && (preset === undefined || preset === '')) return
  const read = ragdollBones({ bones, preset })
  if ('problem' in read) reportProblem(read.problem, site, context)
}

function validateRagdoll(components: readonly SceneComponentJson[], site: RagdollSite, context: ValidationContext): void {
  if (!hasRagdoll(components)) return
  const scale = site.scale ? Math.max(Math.abs(site.scale.x), Math.abs(site.scale.y), Math.abs(site.scale.z)) : 1
  const problem = compositionProblem(components) ?? configProblem(components, scale, context)
  if (problem) reportProblem(problem, site, context)
}

/** The placed node's orientation and scale. Translation cannot affect capsule size. */
function placedFrame(entity: LooseSceneEntity, parent?: THREE.Matrix4) {
  const valid = entityTransformIssues(entity).length === 0
  const [x, y, z] = (valid ? entity.rotation : undefined) ?? [0, 0, 0]
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(x * Math.PI / 180, y * Math.PI / 180, z * Math.PI / 180))
  const scale = new THREE.Vector3(...((valid ? entity.scale : undefined) ?? [1, 1, 1]))
  const origin = new THREE.Vector3()
  const matrix = new THREE.Matrix4().compose(origin, turn, scale)
  // A bone attachment still uses the parent's entity scale, not the glTF node's scale.
  if (parent) matrix.premultiply(parent).decompose(origin, turn, scale)
  return { matrix: matrix.compose(origin, turn, scale), scale }
}

function placedFrames(entries: readonly LooseSceneEntity[], { parents }: SceneHierarchy, root?: THREE.Matrix4) {
  const frames = new Map<number, ReturnType<typeof placedFrame>>()
  for (const index of sceneSpawnOrder(parents)) {
    const entity = entries[index]
    const parent = parents[index]
    if (entity) frames.set(index, placedFrame(entity, parent != null ? frames.get(parent)?.matrix : root))
  }
  return frames
}

export function validateSceneRagdolls(
  entries: readonly { entity: LooseSceneEntity; index: number }[],
  { file, prefabs, componentsOf }: {
    file: string
    prefabs: ReadonlyMap<string, PrefabJson>
    componentsOf: (entity: LooseSceneEntity) => SceneComponentJson[]
  },
  context: ValidationContext,
): void {
  const entities = entries.map(({ entity }) => entity)
  const frames = placedFrames(entities, sceneHierarchy(entities))
  const byRef = Object.fromEntries(prefabs)
  entries.forEach(({ entity, index }, at) => {
    const ref = typeof entity.name === 'string' && entity.name ? entity.name : `entity[${index}]`
    const frame = frames.get(at)
    validateRagdoll(componentsOf(entity), { file, ref, scale: frame?.scale }, context)
    const children = resolvePrefabChildren(entity, byRef)
    const childFrames = placedFrames(children, prefabChildHierarchy(children), frame?.matrix)
    children.forEach((child, childAt) => {
      validateRagdoll(componentList(child.components), { file, ref: `${ref} › ${child.name}`, scale: childFrames.get(childAt)?.scale }, context)
    })
  })
}
