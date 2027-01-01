// What each mesh of a Model is drawn with (issue #490, ADR 0083): the material of its file or its shape, the same one
// moved by the wind, or one that the game gave.
import * as THREE from 'three/webgpu'
import { assetName } from './assets/asset-names.js'
import { isMesh, type SceneMesh } from './assets/model-geometry.js'
import { MaterialVariants } from './material-variants.js'
import { CopiesMesh } from './model-copies-mesh.js'
import { createMatteView } from './model-matte.js'
import { growBall, riseIn, setSway, SWAYED_POSITION, type LiveWind } from './model-wind.js'

/** The Model whose meshes are dressed. */
export interface DressedModel {
  /** What its meshes hang from. */
  readonly root: THREE.Object3D
  /** The box around its own file or shape, in the frame of `root`: the wind moves its lighter versions by the same heights. Empty for a file with nothing to measure. */
  readonly bounds: () => THREE.Box3
  /** The material of its basic shape, which is its own and not shared; null while it draws a file. */
  readonly shape: THREE.NodeMaterial | null
  readonly matte?: boolean
}

/** The material a mesh came with, and the one it was given in its place. */
interface Replaced {
  readonly own: THREE.Material
  readonly worn: THREE.Material
}

/** What a mesh is drawn with, and whether the wind moves it. */
interface Look {
  readonly material: THREE.Material
  readonly sways: boolean
}

/** The materials of the files that the wind moves: never the file's own, which a Model without wind draws too. */
const swaying = new MaterialVariants((variant) => Object.assign(variant, { positionNode: SWAYED_POSITION }))

/** Puts the wind in the material of a shape, or takes out the one it put: a position that the game gave the material by hand stays. */
function setShapeWind(material: THREE.NodeMaterial, sways: boolean): void {
  if (material.positionNode !== (sways ? null : SWAYED_POSITION)) return
  material.positionNode = sways ? SWAYED_POSITION : null
  material.needsUpdate = true
}

/** Where a mesh stands in the frame of `root`, which it hangs from. */
function placeIn(root: THREE.Object3D, mesh: THREE.Object3D): THREE.Matrix4 {
  const place = new THREE.Matrix4()
  for (let at: THREE.Object3D | null = mesh; at && at !== root; at = at.parent) {
    if (at.matrixAutoUpdate) at.updateMatrix()
    place.premultiply(at.matrix)
  }
  return place
}

/** Whether it is many instances that the file has, and not the copies of a Model. */
const isRepeated = (mesh: THREE.Object3D): boolean => mesh instanceof THREE.InstancedMesh && !(mesh instanceof CopiesMesh)

/**
 * How high each vertex of a mesh is in its Model. The box of a file leaves out
 * what the file repeats as GPU instances, and there is none for a damaged one:
 * a mesh with no box to be in goes by its own height.
 */
function riseOf(mesh: SceneMesh, { root, bounds }: DressedModel): THREE.Vector4 {
  const place = placeIn(root, mesh)
  const whole = bounds()
  if (!isRepeated(mesh) && !whole.isEmpty()) return riseIn(whole, place)
  const { geometry } = mesh
  if (geometry.boundingBox === null) geometry.computeBoundingBox()
  return riseIn(new THREE.Box3().copy(geometry.boundingBox ?? whole).applyMatrix4(place), place)
}

/** The names of the materials a file draws its meshes with. */
function materialNames(file: THREE.Object3D): Set<string> {
  const names = new Set<string>()
  file.traverse((object) => {
    if (isMesh(object)) for (const { name } of [object.material].flat()) names.add(name)
  })
  return names
}

/** The materials of one Model. They belong to its meshes, never to the file, which other Models draw. */
export class ModelMaterials {
  /** What the game gave, by the name of the material it replaces; under null, the one for all the others. */
  private readonly given = new Map<string | null, THREE.Material>()
  private readonly replaced = new WeakMap<THREE.Object3D, Replaced>()
  private readonly mattes = new Map<THREE.Object3D, { source: THREE.Material; sways: boolean; view: THREE.Material }>()
  /** The names in each file that arrived, by its url. */
  private readonly files = new Map<string, ReadonlySet<string>>()

  constructor(readonly wind: LiveWind) {}

  give(material: THREE.Material, name: string | null): void {
    this.given.set(name, material)
  }

  /** Takes note of what a file has, before any of its meshes is dressed. */
  fileArrived(src: string, file: THREE.Object3D): void {
    this.files.set(src, materialNames(file))
  }

  forgetFiles(): void {
    this.files.clear()
  }

  dispose(): void {
    this.freeMattes(() => true)
  }

  /**
   * Gives every mesh the material it has to be drawn with. A mesh that asks
   * for none is not touched, so one that the game changed by hand stays; and
   * the one a mesh came with is put back only over one that was given here.
   */
  dress(model: DressedModel): void {
    if (model.shape) setShapeWind(model.shape, !model.matte && this.lookOf(model.shape, model).sways)
    const dressed = new Set<THREE.Object3D>()
    model.root.traverse((object) => {
      if (!isMesh(object)) return
      dressed.add(object)
      this.dressMesh(object, model)
    })
    this.freeMattes((mesh) => !model.matte || !dressed.has(mesh))
  }

  /** Frees the matte views of meshes that are gone (rebuilt copies, a lighter version replaced) or no longer matte. */
  private freeMattes(stale: (mesh: THREE.Object3D) => boolean): void {
    for (const [mesh, { source, view }] of this.mattes) {
      if (!stale(mesh)) continue
      if (view !== source) view.dispose()
      this.mattes.delete(mesh)
    }
  }

  /** Before each frame: what the wind moves is culled by where it can get to. */
  growBalls(root: THREE.Object3D | null): void {
    if (this.wind.wind === 0) return
    root?.traverse((object) => {
      if (isMesh(object)) growBall(object)
    })
  }

  /** The names that were asked for and that one of the files has not. A basic shape has no names. */
  missingNames(): string[] {
    const moved = this.wind.wind > 0 ? this.wind.windMaterials : []
    const replaced = [...this.given.keys()].filter((name) => name !== null)
    return [...this.files].flatMap(([src, names]) => {
      const missing = (asked: readonly string[], what: string): string[] =>
        asked.filter((name) => !names.has(name)).map((name) => `"${assetName(src)}" has no material named "${name}" for ${what}`)
      return [...missing(moved, 'the wind of its Model to move'), ...missing(replaced, 'setMaterial to replace')]
    })
  }

  private dressMesh(mesh: SceneMesh, model: DressedModel): void {
    const { material: shown } = mesh
    // GLTFLoader makes a mesh for each material, never one with several.
    if (Array.isArray(shown)) return
    const before = this.replaced.get(mesh)
    const own = before?.worn === shown ? before.own : shown
    const { material: base, sways } = this.lookOf(own, model)
    const worn = model.matte ? this.matteFor(mesh, base, sways) : base
    if (worn !== shown) mesh.material = worn
    if (worn === own) this.replaced.delete(mesh)
    else this.replaced.set(mesh, { own, worn })
    setSway(mesh, sways ? { wind: this.wind, rise: riseOf(mesh, model) } : null)
  }

  /** What the game gave stays as the game made it: the wind moves only the others. */
  private matteFor(mesh: THREE.Object3D, source: THREE.Material, sways: boolean): THREE.Material {
    const kept = this.mattes.get(mesh)
    if (kept && kept.source === source && kept.sways === sways) return kept.view
    if (kept && kept.view !== kept.source) kept.view.dispose()
    const view = createMatteView(source, sways)
    this.mattes.set(mesh, { source, sways, view })
    return view
  }

  private lookOf(own: THREE.Material, { shape, matte }: DressedModel): Look {
    const isShape = own === shape
    const given = (isShape ? null : this.given.get(own.name)) ?? this.given.get(null)
    if (given) return { material: given, sways: false }
    const { wind, windMaterials } = this.wind
    const sways = wind > 0 && (isShape || windMaterials.length === 0 || windMaterials.includes(own.name))
    return { material: sways && !isShape && !matte ? swaying.of(own) : own, sways }
  }
}
