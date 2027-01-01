import { gltfNodeName } from '../assets/glb-document.js'
import { RigidBody } from '../components/rigid-body.js'

/** A capsule along a joint's segment, sized in character units before entity scale. */
export interface RagdollBone {
  readonly bone: string
  readonly radius: number
  /** Tip to tip, including both rounded ends. */
  readonly height: number
}

const KNIGHT: readonly RagdollBone[] = [
  { bone: 'hips', radius: 0.18, height: 0.43 },
  { bone: 'chest', radius: 0.2, height: 0.46 },
  { bone: 'head', radius: 0.14, height: 0.3 },
  { bone: 'upperarm.l', radius: 0.095, height: 0.34 },
  { bone: 'lowerarm.l', radius: 0.08, height: 0.33 },
  { bone: 'upperarm.r', radius: 0.095, height: 0.34 },
  { bone: 'lowerarm.r', radius: 0.08, height: 0.33 },
  { bone: 'upperleg.l', radius: 0.12, height: 0.47 },
  { bone: 'lowerleg.l', radius: 0.105, height: 0.45 },
  { bone: 'upperleg.r', radius: 0.12, height: 0.47 },
  { bone: 'lowerleg.r', radius: 0.105, height: 0.45 },
]

/** A joint's identity and full parent chain, nearest first, in either glTF or a mounted rig. */
export interface RagdollJoint<T> {
  readonly id: T
  readonly name: string
  readonly ancestors: readonly T[]
}

interface ResolvedBone<T> extends RagdollBone {
  readonly joint: RagdollJoint<T>
  readonly parent: T | undefined
}

type Refused = { readonly problem: string }
type RagdollConfig = Refused | { readonly bones: readonly RagdollBone[]; readonly mass: number }
type ResolvedRagdoll<T> = Refused | { readonly bones: readonly ResolvedBone<T>[]; readonly root: T }

const MIN_SIZE = 0.001
const MAX_SIZE = 1000
const MAX_BONES = 64
const MAX_MASS = 1e9

export function ragdollSizeValid(radius: number, height: number): boolean {
  return radius >= MIN_SIZE && height >= 2 * radius && height <= MAX_SIZE
}

function readBone(value: unknown): RagdollBone | null {
  if (!value || typeof value !== 'object' || !('bone' in value) || !('radius' in value) || !('height' in value)) return null
  const { bone, radius, height } = value
  return typeof bone === 'string' && gltfNodeName(bone).trim() && typeof radius === 'number' && typeof height === 'number' ? { bone, radius, height } : null
}

function entriesOf(bones: unknown, preset: unknown): Refused | { entries: readonly unknown[] } {
  if (preset !== '' && preset !== undefined && preset !== 'waica:tp-knight') return { problem: 'unknown preset; use "waica:tp-knight" or an explicit bones list' }
  const list: unknown = bones === undefined ? [] : bones
  if (!Array.isArray(list)) return { problem: 'bones must be a list' }
  if (preset) return list.length ? { problem: 'use either a preset or a bones list, not both' } : { entries: KNIGHT }
  return validList(list)
}

function validList(entries: readonly unknown[]): Refused | { entries: readonly unknown[] } {
  return entries.length >= 2 && entries.length <= MAX_BONES ? { entries } : { problem: `bones must contain 2 to ${MAX_BONES} capsules` }
}

/** @internal Checks the authored list independently of its eventual rig and body. */
export function ragdollBones({ bones, preset }: { bones?: unknown; preset?: unknown }): Refused | { bones: readonly RagdollBone[] } {
  const read = entriesOf(bones, preset)
  if ('problem' in read) return read
  const { entries } = read
  const parsed: RagdollBone[] = []
  const names = new Set<string>()
  for (const [index, entry] of entries.entries()) {
    const bone = readBone(entry)
    if (!bone) return { problem: `bones[${index}] needs a bone name, numeric radius and numeric height` }
    if (!ragdollSizeValid(bone.radius, bone.height)) return { problem: `bone "${bone.bone}" needs radius at least ${MIN_SIZE} and height between twice the radius and ${MAX_SIZE}` }
    if (names.has(bone.bone)) return { problem: `bone "${bone.bone}" selects a repeated joint` }
    names.add(bone.bone)
    parsed.push(bone)
  }
  return { bones: parsed }
}

/** @internal The authoring checks shared by the runtime and validate_project. */
export function ragdollConfig({ bones, preset, mass }: { bones?: unknown; preset?: unknown; mass: unknown }): RagdollConfig {
  const read = ragdollBones({ bones, preset })
  if ('problem' in read) return read
  const count = read.bones.length
  const share = typeof mass === 'number' ? mass / count : NaN
  const min = RigidBody.params.mass.min
  if (!(share >= min && share <= MAX_MASS)) return { problem: `RigidBody.mass must give each of the ${count} bones a mass from ${min} to ${MAX_MASS}` }
  return { bones: read.bones, mass: share }
}

/** @internal Match the same names on both sides of GLTFLoader, without collapsing joint identities. */
export function resolveRagdoll<T>(bones: readonly RagdollBone[], joints: readonly RagdollJoint<T>[]): ResolvedRagdoll<T> {
  const selected = new Map<T, { bone: RagdollBone; joint: RagdollJoint<T> }>()
  for (const bone of bones) {
    const name = gltfNodeName(bone.bone)
    const matches = joints.filter((joint) => gltfNodeName(joint.name) === name)
    const joint = matches[0]
    if (!joint) return { problem: `bone "${bone.bone}" is not a joint of the mounted skeleton` }
    if (matches.length > 1) return { problem: `bone "${bone.bone}" is ambiguous in the mounted skeleton` }
    if (selected.has(joint.id)) return { problem: `bone "${bone.bone}" selects a repeated joint` }
    selected.set(joint.id, { bone, joint })
  }
  const resolved = [...selected.values()].map(({ bone, joint }) => ({
    ...bone, joint, parent: joint.ancestors.find((id) => selected.has(id)),
  }))
  const roots = resolved.filter(({ parent }) => parent === undefined)
  const root = roots[0]
  return roots.length === 1 && root ? { bones: resolved, root: root.joint.id } : { problem: 'the selected bones must have one root (all others must descend from it)' }
}
