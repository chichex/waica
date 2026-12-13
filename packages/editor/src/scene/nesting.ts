// How a scene's entities nest (issue #299, ADR 0050), as the editor shows and
// edits it: the scene stays one flat list in which a child names its parent,
// and the explorer indents each child under it. Pure: scenes in, scenes out.
import {
  childLocalMatrix,
  childWorldMatrix,
  prefabChildHierarchy,
  prefabChildrenOf,
  resolveSceneSpace,
  sceneHierarchy,
  swapsChildAxes,
  THREE,
  type ChildFrame,
  type PrefabChildJson,
  type PrefabJson,
  type SceneEntityJson,
  type SceneJson,
} from '@waica/engine'

/** Each entity's parent index, as the runtime finds it: missing parents and cycles leave roots. */
const parentsOf = (scene: SceneJson): (number | null)[] => sceneHierarchy(scene.entities).parents

const indexOf = (scene: SceneJson, name: string): number => scene.entities.findIndex((entity) => entity.name === name)

/** How deep each entity hangs: 0 for a root, 1 for its children and so on. */
export function entityDepths(scene: SceneJson): ReadonlyMap<SceneEntityJson, number> {
  return depthsFrom(scene, parentsOf(scene))
}

/** Each entity's depth, from each one's parent index. */
function depthsFrom(scene: SceneJson, parents: readonly (number | null)[]): ReadonlyMap<SceneEntityJson, number> {
  const depths = new Map<SceneEntityJson, number>()
  scene.entities.forEach((entity, index) => {
    let depth = 0
    for (let at = parents[index] ?? null; at !== null; at = parents[at] ?? null) depth += 1
    depths.set(entity, depth)
  })
  return depths
}

/** The indices hanging from `index`, at any depth, in scene order. */
function descendantIndices(parents: readonly (number | null)[], index: number): number[] {
  return parents.flatMap((_, candidate) => {
    for (let at = parents[candidate] ?? null; at !== null; at = parents[at] ?? null) if (at === index) return [candidate]
    return []
  })
}

/** The names of the entities hanging from `name`, at any depth, in scene order. */
export function descendantNames(scene: SceneJson, name: string): string[] {
  const index = indexOf(scene, name)
  if (index < 0) return []
  return descendantIndices(parentsOf(scene), index).flatMap((at) => scene.entities[at]?.name ?? [])
}

/**
 * The scene without `heads` and what hangs from them, at any depth. The heads
 * are matched as objects, so an entity elsewhere that shares a head's name stays.
 */
export function withoutSubtrees(scene: SceneJson, heads: ReadonlySet<SceneEntityJson>): SceneJson {
  const parents = parentsOf(scene)
  const doomed = new Set<number>()
  scene.entities.forEach((entity, index) => {
    if (heads.has(entity)) for (const at of [index, ...descendantIndices(parents, index)]) doomed.add(at)
  })
  return { ...scene, entities: scene.entities.filter((_, index) => !doomed.has(index)) }
}

/** The entities `name` may hang from: any other whose name is its own alone, except the ones hanging from it. */
export function parentCandidates(scene: SceneJson, name: string): string[] {
  const counts = new Map<string, number>()
  for (const entity of scene.entities) counts.set(entity.name, (counts.get(entity.name) ?? 0) + 1)
  const excluded = new Set([name, ...descendantNames(scene, name)])
  return scene.entities.map((entity) => entity.name).filter((candidate) => !excluded.has(candidate) && counts.get(candidate) === 1)
}

const STEP = 1000
const rounded = (value: number): number => Math.round(value * STEP) / STEP + 0

/** Three numbers from a declared field, each one it leaves out (a 2-number position's z, an absent field) at `fallback`. */
const padded = (values: readonly number[] = [], fallback: number): [number, number, number] => [
  values[0] ?? fallback,
  values[1] ?? fallback,
  values[2] ?? fallback,
]

/** An entity's declared transform as a matrix in its parent's frame. */
function localMatrix(entity: SceneEntityJson): THREE.Matrix4 {
  const rad = THREE.MathUtils.degToRad
  const [rx, ry, rz] = padded(entity.rotation, 0)
  const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(rx), rad(ry), rad(rz), 'XYZ'))
  return new THREE.Matrix4().compose(new THREE.Vector3(...padded(entity.position, 0)), turn, new THREE.Vector3(...padded(entity.scale, 1)))
}

/** An entity's world matrix, and whether the engine holds it mirrored: its world x scale negative (ADR 0062). */
interface WorldFrame {
  readonly matrix: THREE.Matrix4
  readonly mirrored: boolean
}

const ROOT_FRAME: WorldFrame = { matrix: new THREE.Matrix4(), mirrored: false }

/** Whether the scene draws through the isometric projection, which only a 2D scene does. */
const isometric = (scene: SceneJson): boolean => resolveSceneSpace(scene.render) === '2d' && scene.render?.projection === 'isometric'

/** The frame a child of `parent` hangs in: mirrored, in an isometric scene, it swaps the child's logical axes (ADR 0063). */
const childFrame = (scene: SceneJson, parent: WorldFrame): ChildFrame => ({
  matrix: parent.matrix,
  swapsAxes: swapsChildAxes(parent.mirrored, isometric(scene) ? 'isometric' : null),
})

/**
 * Where an entity stands in the world, through its parents' declared
 * transforms, as the engine places it (a bone counts as its entity's frame).
 * The engine holds a root's scale as declared and a child's as its world
 * matrix decomposes, so a root is mirrored by its x scale alone and a child
 * whenever its world matrix flips.
 */
function worldFrame(scene: SceneJson, parents: readonly (number | null)[], index: number): WorldFrame {
  const lineage: SceneEntityJson[] = []
  for (let at: number | null = index; at !== null; at = parents[at] ?? null) {
    const entity = scene.entities[at]
    if (entity) lineage.unshift(entity)
  }
  let frame: WorldFrame | null = null
  for (const entity of lineage) {
    if (!frame) {
      frame = { matrix: localMatrix(entity), mirrored: padded(entity.scale, 1)[0] < 0 }
      continue
    }
    const matrix = childWorldMatrix(childFrame(scene, frame), localMatrix(entity), new THREE.Matrix4())
    frame = { matrix, mirrored: matrix.determinant() < 0 }
  }
  return frame ?? ROOT_FRAME
}

/** `matrix` as the entity's declared transform, rounded to 0.001: a 2-number position stays one while z is 0, and an identity rotation or scale leaves the file. */
function withMatrix(entity: SceneEntityJson, matrix: THREE.Matrix4): SceneEntityJson {
  const position = new THREE.Vector3()
  const turn = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  matrix.decompose(position, turn, scale)
  const euler = new THREE.Euler().setFromQuaternion(turn, 'XYZ')
  const deg = (radians: number): number => rounded(THREE.MathUtils.radToDeg(radians))
  const next: SceneEntityJson = { ...entity }
  delete next.rotation
  delete next.scale
  const [x, y, z] = [rounded(position.x), rounded(position.y), rounded(position.z)]
  next.position = entity.position?.length === 3 || z !== 0 ? [x, y, z] : [x, y]
  const rotation: [number, number, number] = [deg(euler.x), deg(euler.y), deg(euler.z)]
  if (rotation.some((angle) => angle !== 0)) next.rotation = rotation
  const scaled: [number, number, number] = [rounded(scale.x), rounded(scale.y), rounded(scale.z)]
  if (scaled.some((factor) => factor !== 1)) next.scale = scaled
  return next
}

/** The entity hanging from `parent` (none: a root), its folder its parent's, its bone dropped. */
function relinked(entity: SceneEntityJson, parent: SceneEntityJson | undefined): SceneEntityJson {
  const next: SceneEntityJson = { ...entity }
  delete next.parent
  delete next.bone
  delete next.folder
  const folder = parent ? parent.folder : entity.folder
  return { ...next, ...(parent ? { parent: parent.name } : {}), ...(folder != null ? { folder } : {}) }
}

/** The world frame of the entity at `target`, what a child of it hangs in; the identity for a root (null). */
const frameOf = (scene: SceneJson, parents: readonly (number | null)[], target: number | null): WorldFrame =>
  target === null ? ROOT_FRAME : worldFrame(scene, parents, target)

/**
 * Hangs `name` from `parent`, or makes it a root with null, keeping it where
 * it stands in the world: its transform is rewritten in its new parent's
 * frame. Its bone is dropped (a new one is chosen after) and it joins its
 * parent's folder. Attached, it and what hangs from it move to just after the
 * parent's own subtree, so the flat list reads as a tree. The current
 * parent, a parent that is the entity itself or hangs from it, or a name the
 * scene lacks, changes nothing.
 */
export function setEntityParent(scene: SceneJson, name: string, parent: string | null): SceneJson {
  const index = indexOf(scene, name)
  const entity = scene.entities[index]
  const target = parent === null ? null : indexOf(scene, parent)
  if (!entity || target === -1 || (entity.parent ?? null) === parent) return scene
  const parents = parentsOf(scene)
  const subtree = [index, ...descendantIndices(parents, index)]
  if (target !== null && subtree.includes(target)) return scene
  const local = childLocalMatrix(childFrame(scene, frameOf(scene, parents, target)), worldFrame(scene, parents, index).matrix, new THREE.Matrix4())
  const moved = withMatrix(relinked(entity, scene.entities[target ?? -1]), local)
  const entities = scene.entities.map((candidate, at) => (at === index ? moved : candidate))
  if (target === null) return { ...scene, entities }
  const block = subtree.flatMap((at) => entities[at] ?? [])
  const rest = entities.filter((_, at) => !subtree.includes(at))
  const parentBlock = new Set([target, ...descendantIndices(parents, target)].map((at) => entities[at]))
  const last = rest.reduce((found, candidate, at) => (parentBlock.has(candidate) ? at : found), -1)
  rest.splice(last + 1, 0, ...block)
  return { ...scene, entities: rest }
}

/** Hangs a child from a bone of its parent's Model (3D), or from the parent itself with null; a root changes nothing. */
export function setEntityBone(scene: SceneJson, name: string, bone: string | null): SceneJson {
  return {
    ...scene,
    entities: scene.entities.map((entity) => {
      if (entity.name !== name || entity.parent === undefined) return entity
      const next: SceneEntityJson = { ...entity }
      delete next.bone
      return bone ? { ...next, bone } : next
    }),
  }
}

/** An entity as the explorer lists it, indented by how deep it hangs. */
export interface NestedRow {
  entity: SceneEntityJson
  depth: number
}

/**
 * The explorer's branches of the scene's lists, its hierarchy read once:
 * given a group (the entities listed together: the scene's root level, or
 * one folder), each entity whose parent is in the group goes right under it,
 * after its earlier siblings; every other one heads a branch where it
 * stands. Keyed by the head, in group order; depths count every ancestor in
 * the scene.
 */
export function sceneBranches(scene: SceneJson): (group: readonly SceneEntityJson[]) => Map<SceneEntityJson, NestedRow[]> {
  const parents = parentsOf(scene)
  const depths = depthsFrom(scene, parents)
  const parentOf = new Map(scene.entities.map((entity, index) => [entity, scene.entities[parents[index] ?? -1]]))
  return (group) => {
    const inGroup = new Set(group)
    const children = new Map<SceneEntityJson, SceneEntityJson[]>()
    const heads: SceneEntityJson[] = []
    for (const entity of group) {
      const parent = parentOf.get(entity)
      if (!parent || !inGroup.has(parent)) heads.push(entity)
      else if (children.has(parent)) children.get(parent)?.push(entity)
      else children.set(parent, [entity])
    }
    const branch = (entity: SceneEntityJson): NestedRow[] => [
      { entity, depth: depths.get(entity) ?? 0 },
      ...(children.get(entity) ?? []).flatMap(branch),
    ]
    return new Map(heads.map((head) => [head, branch(head)]))
  }
}

/** A prefab's child as the explorer lists it (ADR 0061), indented by how deep it hangs below the prefab's root: 0 for the root's own children. */
export interface PrefabChildRow {
  child: PrefabChildJson
  depth: number
}

/**
 * A prefab's children as the explorer lists them under the prefab, or under
 * an instance of it (ADR 0061): each one right under the child it hangs from,
 * after its earlier siblings, as the engine spawns them; a child whose parent
 * cannot be followed hangs from the root, as it does at runtime.
 */
export function prefabChildRows(prefab: Pick<PrefabJson, 'children'> | undefined): PrefabChildRow[] {
  const children = prefabChildrenOf(prefab)
  const { parents } = prefabChildHierarchy(children)
  const under = new Map<number | null, number[]>()
  parents.forEach((parent, index) => under.set(parent, [...(under.get(parent) ?? []), index]))
  const branch = (parent: number | null, depth: number): PrefabChildRow[] =>
    (under.get(parent) ?? []).flatMap((index) => {
      const child = children[index]
      return child ? [{ child, depth }, ...branch(index, depth + 1)] : []
    })
  return branch(null, 0)
}
