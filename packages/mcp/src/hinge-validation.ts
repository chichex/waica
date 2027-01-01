import {
  Collider, RigidBody, colliderProblem, hingeConfig, prefabChildrenOf, readHeightmapFields, resolveHingeTarget,
  resolvePrefabChildren, rigidBodyProblem, type PrefabJson, type SceneComponentJson,
} from '@waica/engine'
import { componentList } from './component-validation.js'
import { propsOf, toFindings } from './physics-param-validation.js'
import type { LooseSceneEntity, ValidationFinding } from './validation-context.js'

interface JointCarrier {
  name: string | undefined
  scope: object
  ref: string
  components: readonly SceneComponentJson[]
}

const has = (components: readonly SceneComponentJson[], type: string): boolean => components.some((component) => component.type === type)

/** Whether the effective authoring composition can build a body. Model files can still fail to load at runtime. */
function canBuildBody(components: readonly SceneComponentJson[]): boolean {
  const collider = { ...new Collider(), ...propsOf(components, 'Collider') }
  const rigid = has(components, 'RigidBody')
  const platform = has(components, 'MovingPlatform') && collider.sensor === false
  // A heightmap installs its own fixed mesh Collider once the image arrives.
  if (!has(components, 'Collider')) return !rigid && !platform && hasHeightmapSource(propsOf(components, 'Model'))
  if (colliderProblem(collider) !== null) return false
  if (rigid && !platform && rigidBodyProblem({ ...new RigidBody(), ...propsOf(components, 'RigidBody') }) !== null) return false
  return canBuildShape(components, collider.shape, rigid || platform)
}

function canBuildShape(components: readonly SceneComponentJson[], shape: Collider['shape'], moving: boolean): boolean {
  if (shape === 'mesh' && moving) return false
  return shape !== 'hull' && shape !== 'mesh' || hasModelSource(propsOf(components, 'Model'))
}

const hasHeightmapSource = (model: Record<string, unknown>): boolean => readHeightmapFields(model).fields !== null

function hasModelSource(model: Record<string, unknown>): boolean {
  if (Object.hasOwn(model, 'heightmap')) return hasHeightmapSource(model)
  return typeof model.src === 'string' && model.src !== ''
}

function targetProblem(leaf: JointCarrier, target: string, { entries, template }: { entries: readonly JointCarrier[]; template: boolean }): string | undefined {
  const match = resolveHingeTarget(leaf, target, entries)
  const name = JSON.stringify(target)
  switch (match.kind) {
    case 'missing': return template ? undefined : `hingeTarget ${name} does not name an entity in the scene.`
    case 'ambiguous': return `hingeTarget ${name} is ambiguous.`
    case 'self': return `hingeTarget ${name} names the leaf itself; it must name another entity.`
    case 'target': return canBuildBody(match.entry.components) ? undefined : `hingeTarget ${name} cannot create a physics body.`
  }
}

function hingeFindings(leaf: JointCarrier, entries: readonly JointCarrier[], { file, template }: { file: string; template: boolean }): ValidationFinding[] {
  const props = propsOf(leaf.components, 'RigidBody')
  const config = hingeConfig(props)
  if (config.kind === 'off') return []
  const where = { file, ref: leaf.ref, code: 'invalid-rigid-body-param', component: 'RigidBody' } as const
  if (config.kind === 'invalid') return toFindings(config.problems, where)
  const { target } = config.params
  const problem = target === undefined ? undefined : targetProblem(leaf, target, { entries, template })
  const findings = problem ? toFindings([['hingeTarget', problem]], where) : []
  if (!canSwing(leaf, template)) {
    const joint = config.kind === 'ball' ? 'hingeEnabled with hingeType ball' : 'hingeEnabled'
    findings.push(...toFindings([['hingeEnabled', `${joint} needs a dynamic body with a valid solid Collider and unlocked rotation.`]], where))
  }
  return findings
}

function canSwing({ name, components }: JointCarrier, template: boolean): boolean {
  if (!dynamicSolid(components)) return false
  // A template root may receive a Collider from the scene entry. The effective scene composition is authoritative.
  const deferred = template && name === undefined && !has(components, 'Collider')
  return deferred || canBuildBody(components)
}

function dynamicSolid(components: readonly SceneComponentJson[]): boolean {
  const { type = 'dynamic', lockRotations = false } = propsOf(components, 'RigidBody')
  const { sensor = false } = propsOf(components, 'Collider')
  return type === 'dynamic' && lockRotations === false && sensor === false && !has(components, 'MovingPlatform')
}

/** A prefab template has no scene name for its root or external bodies to resolve against. */
export function prefabHingeFindings({ prefab, file, ref }: { prefab: PrefabJson; file: string; ref: string }): ValidationFinding[] {
  const entries: JointCarrier[] = [{ name: undefined, ref, scope: prefab, components: componentList(prefab.components) }]
  for (const child of prefabChildrenOf(prefab)) {
    entries.push({ name: child.name, ref: child.name, scope: prefab, components: componentList(child.components) })
  }
  return entries.flatMap((leaf) => hingeFindings(leaf, entries, { file, template: true }))
}

/** The scene roots and effective prefab children in the same name scopes the runtime uses. */
export function sceneHingeFindings(
  entries: readonly { entity: LooseSceneEntity; index: number }[],
  { file, prefabs, componentsOf }: {
    file: string
    prefabs: ReadonlyMap<string, PrefabJson>
    componentsOf: (entity: LooseSceneEntity) => SceneComponentJson[]
  },
): ValidationFinding[] {
  const byRef = Object.fromEntries(prefabs)
  const scene = entries.flatMap(({ entity, index }): JointCarrier[] => {
    const name = typeof entity.name === 'string' ? entity.name : undefined
    const ref = name || `entity[${index}]`
    const children = resolvePrefabChildren(entity, byRef)
    return [
      { name, ref, scope: entity, components: componentsOf(entity) },
      ...children.map((child) => ({ name: child.name, ref: `${ref} › ${child.name}`, scope: entity, components: componentList(child.components) })),
    ]
  })
  return scene.flatMap((leaf) => hingeFindings(leaf, scene, { file, template: false }))
}
