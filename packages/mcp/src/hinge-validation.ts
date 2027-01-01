import {
  Collider, RigidBody, THREE, ballPivots, colliderProblem, entityTransformIssues, hingeConfig, prefabChildrenOf, readHeightmapFields, resolveHingeTarget,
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
  /** Only a scene root has a world pose known without placing a hierarchy or loading a Model. */
  root?: LooseSceneEntity
}

type JointConfig = Extract<ReturnType<typeof hingeConfig>, { kind: 'hinge' | 'ball' }>
type JointScope = { entries: readonly JointCarrier[]; file: string; template: boolean; cycles: ReadonlySet<JointCarrier> }
const configOf = (entry: JointCarrier) => hingeConfig(propsOf(entry.components, 'RigidBody'))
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

function rootPose(entity: LooseSceneEntity | undefined): Parameters<typeof ballPivots>[0] | undefined {
  if (!entity || entityTransformIssues(entity).length > 0) return undefined
  const { position: [x, y, z = 0] = [0, 0, 0], rotation: [rx, ry, rz] = [0, 0, 0] } = entity
  const rad = THREE.MathUtils.degToRad
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(rx), rad(ry), rad(rz)))
  return { translation: { x, y, z }, rotation }
}

function resolvedTargetProblem(leaf: JointCarrier, target: JointCarrier, config: JointConfig): string | undefined {
  if (!canBuildBody(target.components)) return 'cannot create a physics body.'
  if (config.kind !== 'ball') return undefined
  const from = rootPose(leaf.root)
  const to = rootPose(target.root)
  if (from && to && !ballPivots(from, to, config.params.pivot)) return 'puts the ball pivot outside the Rapier joint range.'
  return undefined
}

function targetProblem(leaf: JointCarrier, config: JointConfig, { entries, template, cycles }: JointScope): string | undefined {
  const { target } = config.params
  if (target === undefined) return undefined
  const match = resolveHingeTarget(leaf, target, entries)
  const name = JSON.stringify(target)
  switch (match.kind) {
    case 'missing': return template ? undefined : `hingeTarget ${name} does not name an entity in the scene.`
    case 'ambiguous': return `hingeTarget ${name} is ambiguous.`
    case 'self': return `hingeTarget ${name} names the leaf itself; it must name another entity.`
    case 'target': {
      const problem = resolvedTargetProblem(leaf, match.entry, config)
      if (problem) return `hingeTarget ${name} ${problem}`
      if (cycles.has(leaf)) return `hingeTarget ${name} forms a cycle in a branch with a ball joint; the joints cannot mount.`
      return undefined
    }
  }
}

function hingeFindings(leaf: JointCarrier, scope: JointScope): ValidationFinding[] {
  const config = configOf(leaf)
  if (config.kind === 'off') return []
  const where = { file: scope.file, ref: leaf.ref, code: 'invalid-rigid-body-param', component: 'RigidBody' } as const
  if (config.kind === 'invalid') return toFindings(config.problems, where)
  const problem = targetProblem(leaf, config, scope)
  const findings = problem ? toFindings([['hingeTarget', problem]], where) : []
  if (!canSwing(leaf, scope.template)) {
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

type JointLinks = ReadonlyMap<JointCarrier, JointCarrier>

function linkedTargets(entries: readonly JointCarrier[]): JointLinks {
  const links = new Map<JointCarrier, JointCarrier>()
  for (const entry of entries) {
    const config = configOf(entry)
    if (config.kind !== 'ball' && config.kind !== 'hinge') continue
    if (config.params.target === undefined) continue
    const match = resolveHingeTarget(entry, config.params.target, entries)
    if (match.kind === 'target') links.set(entry, match.entry)
  }
  return links
}

function findCycle(start: JointCarrier, links: JointLinks, visited: Map<JointCarrier, JointCarrier>): JointCarrier | undefined {
  let next: JointCarrier | undefined = start
  while (next && !visited.has(next)) {
    visited.set(next, start)
    next = links.get(next)
  }
  return next && visited.get(next) === start ? next : undefined
}

/** A dependency cycle only prevents mounting in a branch reachable upstream from a ball. */
function ballBranchCycles(entries: readonly JointCarrier[]): ReadonlySet<JointCarrier> {
  const balls = entries.filter((entry) => configOf(entry).kind === 'ball')
  const cycles = new Set<JointCarrier>()
  if (balls.length === 0) return cycles
  const links = linkedTargets(entries)
  const visited = new Map<JointCarrier, JointCarrier>()
  for (const ball of balls) {
    for (let next = findCycle(ball, links, visited); next && !cycles.has(next); next = links.get(next)) cycles.add(next)
  }
  return cycles
}

function jointFindings(entries: readonly JointCarrier[], { file, template }: { file: string; template: boolean }): ValidationFinding[] {
  const scope = { entries, file, template, cycles: ballBranchCycles(entries) }
  return entries.flatMap((leaf) => hingeFindings(leaf, scope))
}

/** A prefab template has no scene name for its root or external bodies to resolve against. */
export function prefabHingeFindings({ prefab, file, ref }: { prefab: PrefabJson; file: string; ref: string }): ValidationFinding[] {
  const entries: JointCarrier[] = [{ name: undefined, ref, scope: prefab, components: componentList(prefab.components) }]
  for (const child of prefabChildrenOf(prefab)) {
    entries.push({ name: child.name, ref: child.name, scope: prefab, components: componentList(child.components) })
  }
  return jointFindings(entries, { file, template: true })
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
      { name, ref, scope: entity, components: componentsOf(entity), root: entity.parent === undefined ? entity : undefined },
      ...children.map((child) => ({ name: child.name, ref: `${ref} › ${child.name}`, scope: entity, components: componentList(child.components) })),
    ]
  })
  return jointFindings(scene, { file, template: false })
}
