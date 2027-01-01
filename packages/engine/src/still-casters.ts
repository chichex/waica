// Which of what casts a shadow stands still, asked once for each frame of the engine (issue #549, ADR 0090).
import * as THREE from 'three/webgpu'
import { addAttribute, addValue, describeGeometry, describeMaterial, Signature } from './caster-signature.js'
import { CopiesMesh } from './model-copies-mesh.js'
import { windReach } from './model-wind.js'

/**
 * How many walks in a row have to find something unchanged before it counts as still. What moves only in the Simulation
 * Steps is found unchanged in the frames between them, on a screen faster than the steps, and must not pass for still there.
 */
export const STILL_AFTER = 8

/** One object that casts a shadow. */
export interface Caster {
  readonly object: THREE.Object3D
  /** Whether the last `STILL_AFTER` walks found it unchanged, and can be told to have. */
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
  /** How many walks in a row found it as the one before. */
  unchanged: number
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

/** Where a mesh is drawn, and at how many places. Returns whether that only changes where the signature can see it. */
function describePlace(signature: Signature, mesh: THREE.Mesh): boolean {
  for (const element of mesh.matrixWorld.elements) signature.add(element)
  signature.add(mesh.layers.mask)
  signature.add(mesh.frustumCulled)
  if (mesh instanceof CopiesMesh) {
    // Not its instance buffer, which every map writes with the copies it sees.
    signature.add(mesh.castRevision?.())
    addValue(signature, mesh.boundingBox)
  } else if (mesh instanceof THREE.InstancedMesh) {
    signature.add(mesh.count)
    return addAttribute(signature, mesh.instanceMatrix)
  }
  return true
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
    // It holds the scene and what casts in it: kept no longer than the frame it is of.
    this.taken = null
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
    const { fixed, unchanged, revision } = this.look(object, (signature) => this.describe(signature, object))
    return { object, still: fixed && unchanged >= STILL_AFTER, revision }
  }

  private describe(signature: Signature, object: THREE.Object3D): boolean {
    if (!mayStandStill(object)) return false
    const { geometry } = object
    const shape = this.look(geometry, (own) => describeGeometry(own, geometry))
    signature.add(shape.revision)
    let fixed = shape.fixed
    const materials: readonly (THREE.Material | null | undefined)[] = [object.material].flat()
    for (const material of materials) {
      // three draws nothing for a group with no material.
      if (!material) {
        signature.add(null)
        continue
      }
      const skin = this.look(material, (own) => describeMaterial(own, material))
      signature.add(skin.revision)
      fixed = fixed && skin.fixed
    }
    const placed = describePlace(signature, object)
    return fixed && placed
  }

  /** Describes something once for each walk, and gives it another revision when the description changed. */
  private look(key: object, describe: (signature: Signature) => boolean): Seen {
    let seen = this.seen.get(key)
    if (!seen) {
      seen = { signature: new Signature(), walk: 0, revision: 0, fixed: false, unchanged: 0 }
      this.seen.set(key, seen)
    }
    if (seen.walk === this.frame) return seen
    seen.walk = this.frame
    seen.fixed = describe(seen.signature)
    if (seen.signature.take()) {
      this.revisions += 1
      seen.revision = this.revisions
      seen.unchanged = 0
    } else seen.unchanged += 1
    return seen
  }
}
