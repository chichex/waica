// Which of what casts a shadow stands still, asked once for each frame of the engine (issue #549, ADR 0090).
import * as THREE from 'three/webgpu'
import { addAttribute, addValue, describeGeometry, describeMaterial, Signature } from './caster-signature.js'
import { CopiesMesh } from './model-copies-mesh.js'
import { windReach } from './model-wind.js'

/** One object that casts a shadow. */
export interface Caster {
  readonly object: THREE.Object3D
  /** Whether it is as the walk before this one found it, and can be told to be. */
  readonly still: boolean
  /** Another number every time a still caster changed. */
  readonly revision: number
}

export interface Census {
  readonly casters: readonly Caster[]
  /** Something is drawn in a way that the walk cannot follow: every map is drawn whole. */
  readonly whole: boolean
}

/** What is known of an object, a geometry or a material. */
interface Seen {
  readonly signature: Signature
  walk: number
  revision: number
  /** It only changes where its signature can see it. */
  fixed: boolean
  changed: boolean
}

/** A mesh of which every change that a shadow can see is one this walk reads. */
function mayStandStill(object: THREE.Object3D): object is THREE.Mesh {
  if (!(object instanceof THREE.Mesh) || object instanceof THREE.SkinnedMesh || object instanceof THREE.BatchedMesh) return false
  if (object.morphTargetInfluences !== undefined) return false
  // The engine's copies say themselves when what they cast changes; any other hook can change anything.
  if (object instanceof CopiesMesh && object.castRevision) return true
  return object.onBeforeShadow === THREE.Object3D.prototype.onBeforeShadow
}

function isDrawn(object: THREE.Object3D): boolean {
  return object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points || object instanceof THREE.Sprite
}

/** A render bundle is drawn without asking, and an LOD chooses its level while a map is drawn. */
function isUnfollowed(object: THREE.Object3D): boolean {
  return Reflect.get(object, 'isBundleGroup') === true || (object instanceof THREE.LOD && object.autoUpdate)
}

/** Where a mesh is drawn, and at how many places. */
function describePlace(signature: Signature, mesh: THREE.Mesh): void {
  for (const element of mesh.matrixWorld.elements) signature.add(element)
  signature.add(mesh.layers.mask)
  signature.add(mesh.frustumCulled)
  if (mesh instanceof CopiesMesh) {
    // Not its instance buffer, which every map writes with the copies it sees.
    signature.add(mesh.castRevision?.())
    addValue(signature, mesh.boundingBox)
  } else if (mesh instanceof THREE.InstancedMesh) {
    signature.add(mesh.count)
    addAttribute(signature, mesh.instanceMatrix)
  }
}

/** Whether a camera draws the object, by the tests of three's own projection. */
export function inShadowView(object: THREE.Object3D, camera: THREE.Camera, frustum: THREE.Frustum): boolean {
  if (!object.layers.test(camera.layers)) return false
  // Copies are culled one by one, so what holds them all is asked for.
  if (object instanceof CopiesMesh) {
    const box = object.boundingBox
    return !box || frustum.intersectsBox(box.clone().expandByScalar(windReach(object)).applyMatrix4(object.matrixWorld))
  }
  if (!object.frustumCulled) return true
  // Measuring a skinned mesh that three has not drawn yet would change what it culls it by.
  if (object instanceof THREE.SkinnedMesh && object.boundingSphere === null) return true
  return object.intersectsFrustum(frustum)
}

/** The casters of a scene, and the frame of the engine they are asked in. */
export class StillCasters {
  private open = false
  private frame = 0
  private revisions = 0
  private readonly seen = new WeakMap<object, Seen>()
  private taken: { readonly frame: number; readonly scene: THREE.Object3D; readonly census: Census } | null = null

  openFrame(): void {
    this.frame += 1
    this.open = true
  }

  closeFrame(): void {
    this.open = false
  }

  /** The frame being drawn; null for a draw that is not the engine's own. */
  get current(): number | null {
    return this.open ? this.frame : null
  }

  /** What casts in the scene, by world matrices that are current. It walks the scene once for each frame. */
  census(scene: THREE.Object3D): Census {
    if (this.taken?.frame === this.frame && this.taken.scene === scene) return this.taken.census
    const census = this.walk(scene)
    this.taken = { frame: this.frame, scene, census }
    return census
  }

  private walk(scene: THREE.Object3D): Census {
    const casters: Caster[] = []
    let whole = false
    const visit = (object: THREE.Object3D): void => {
      if (!object.visible) return
      whole = whole || isUnfollowed(object)
      if (object.castShadow && isDrawn(object)) casters.push(this.caster(object))
      for (const child of object.children) visit(child)
    }
    visit(scene)
    return { casters, whole }
  }

  private caster(object: THREE.Object3D): Caster {
    const { fixed, changed, revision } = this.look(object, (signature) => this.describe(signature, object))
    return { object, still: fixed && !changed, revision }
  }

  private describe(signature: Signature, object: THREE.Object3D): boolean {
    if (!mayStandStill(object)) return false
    const { geometry } = object
    const shape = this.look(geometry, (own) => describeGeometry(own, geometry))
    signature.add(shape.revision)
    let fixed = shape.fixed
    const materials: readonly THREE.Material[] = [object.material].flat()
    for (const material of materials) {
      const skin = this.look(material, (own) => describeMaterial(own, material))
      signature.add(skin.revision)
      fixed = fixed && skin.fixed
    }
    describePlace(signature, object)
    return fixed
  }

  /** Describes something once for each walk, and gives it another revision when the description changed. */
  private look(key: object, describe: (signature: Signature) => boolean): Seen {
    let seen = this.seen.get(key)
    if (!seen) {
      seen = { signature: new Signature(), walk: 0, revision: 0, fixed: false, changed: true }
      this.seen.set(key, seen)
    }
    if (seen.walk === this.frame) return seen
    seen.walk = this.frame
    seen.fixed = describe(seen.signature)
    seen.changed = seen.signature.take()
    if (seen.changed) {
      this.revisions += 1
      seen.revision = this.revisions
    }
    return seen
  }
}
