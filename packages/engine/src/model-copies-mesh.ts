// Draws the copies of a Model (issue #482, ADR 0078): one draw call for each of its materials, of the copies alone that
// what is being drawn can see.
import * as THREE from 'three/webgpu'
import { eulerOf } from './entity-transform.js'
import { frustumOf } from './in-view.js'
import type { CopyPlace } from './model-copies.js'
import { joinModelParts, type ModelPart } from './model-parts.js'

/** How many copies a Model has, and how many of them the camera saw in the last frame that drew it. */
export interface ModelCopyCount {
  readonly total: number
  readonly drawn: number
}

/** The part the copies take in the shadows of the scene, as `Model` declares it. */
export interface CopiesShadows {
  readonly cast: boolean
  readonly receive: boolean
}

/** A copy, in the frame of the entity: where it stands and the ball around it. */
interface PlacedCopy {
  readonly matrix: THREE.Matrix4
  readonly ball: THREE.Sphere
  /** How far ahead of the camera that is drawing it is. */
  ahead: number
}

function placedCopy({ position, rotation, scale }: CopyPlace, ball: THREE.Sphere): PlacedCopy {
  const turn = new THREE.Quaternion().setFromEuler(eulerOf(rotation))
  const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...position), turn, new THREE.Vector3(...scale))
  return { matrix, ball: ball.clone().applyMatrix4(matrix), ahead: 0 }
}

/** One material of the model, drawn in one call at every copy that `show` last found in view. */
class CopiesMesh extends THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material> {
  /** The copy whose matrix each place of the buffer holds. */
  private readonly held: PlacedCopy[] = []

  constructor({ geometry, material }: ModelPart, capacity: number) {
    super(geometry, material, capacity)
    this.name = 'waica:model-copies'
    this.count = 0
    // `show` culls copy by copy, and it has to run to find that none is in view.
    this.frustumCulled = false
  }

  /** A copy is not an entity: neither the Pointer nor a click in the editor finds one. */
  override raycast(): void {}

  /**
   * Keeps the copies that `camera` sees, in the order three gives the objects of a scene: the nearest first, so the
   * GPU skips what they cover, or the farthest first when they are transparent, and as they are in the list at the same
   * distance. The buffer goes to the GPU again only when they are
   * others than before: three compares its version in every render, each shadow map being one, so it needs no
   * `DynamicDrawUsage`, which would send it in all of them.
   */
  show(camera: THREE.Camera, copies: readonly PlacedCopy[]): void {
    let count = 0
    let changed = false
    for (const copy of this.inOrder(camera, copies)) {
      if (this.held[count] !== copy) {
        this.held[count] = copy
        this.setMatrixAt(count, copy.matrix)
        changed = true
      }
      count += 1
    }
    this.count = count
    if (changed) this.instanceMatrix.needsUpdate = true
  }

  private inOrder(camera: THREE.Camera, copies: readonly PlacedCopy[]): PlacedCopy[] {
    const frustum = frustumOf(camera, this.matrixWorld)
    const toCamera = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, this.matrixWorld)
    const center = new THREE.Vector3()
    const seen = copies.filter((copy) => frustum.intersectsSphere(copy.ball))
    for (const copy of seen) copy.ahead = -center.copy(copy.ball.center).applyMatrix4(toCamera).z
    const way = this.material.transparent ? -1 : 1
    return seen.sort((one, other) => way * (one.ahead - other.ahead))
  }
}

/**
 * The copies of a Model under its root. `place` says where they are and `draw`
 * what each one is, in any order: a file arrives after its places. Each
 * material has two meshes over one geometry, one that the camera draws and one
 * for the shadow maps: three draws the maps in the middle of the camera's
 * pass, and on WebGPU a buffer written for a light would show its copies in
 * the frame too. The second one has no copies but while a map is being drawn,
 * so the camera draws none of it.
 */
export class CopiesDrawing {
  readonly count = { total: 0, drawn: 0 }
  private places: readonly CopyPlace[] = []
  private copies: readonly PlacedCopy[] = []
  private parts: readonly ModelPart[] = []
  /** The box around the model, in its own frame. */
  private readonly bounds = new THREE.Box3()
  /** How many copies the meshes have room for: a buffer never grows. */
  private capacity = 0
  private seen: CopiesMesh[] = []
  private casting: CopiesMesh[] = []

  constructor(private readonly root: THREE.Object3D, private shadows: CopiesShadows) {}

  /** Puts the copies in these places, instead of wherever there were any. */
  place(places: readonly CopyPlace[]): void {
    this.places = places
    // Twice the room at least, so a game that adds copies one by one does not make new meshes for each.
    if (places.length > this.capacity) this.makeRoom(Math.max(places.length, this.capacity * 2))
    this.arrange()
  }

  /** Makes each copy one of `model`, which is only read: the geometry of the copies is their own, and the materials are its. */
  draw(model: THREE.Object3D): void {
    this.dispose()
    this.parts = joinModelParts(model)
    this.bounds.setFromObject(model, true)
    this.makeRoom(this.places.length)
    this.arrange()
  }

  takePart(shadows: CopiesShadows): void {
    this.shadows = shadows
    for (const mesh of this.casting) mesh.visible = shadows.cast
    // Both the same: three builds another shader for a mesh that receives shadows than for one that does not.
    for (const mesh of [...this.seen, ...this.casting]) mesh.receiveShadow = shadows.receive
  }

  dispose(): void {
    this.removeMeshes()
    this.freeParts()
  }

  private makeRoom(capacity: number): void {
    this.removeMeshes()
    this.capacity = capacity
    if (capacity === 0) return
    this.seen = this.parts.map((part) => this.seenMesh(part, capacity))
    this.casting = this.parts.map((part) => this.castingMesh(part, capacity))
    for (const mesh of [...this.seen, ...this.casting]) this.root.add(mesh)
    this.takePart(this.shadows)
  }

  private seenMesh(part: ModelPart, capacity: number): CopiesMesh {
    const mesh = new CopiesMesh(part, capacity)
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      mesh.show(camera, this.copies)
      this.count.drawn = mesh.count
    }
    return mesh
  }

  private castingMesh(part: ModelPart, capacity: number): CopiesMesh {
    const mesh = new CopiesMesh(part, capacity)
    mesh.castShadow = true
    // The camera of the map: a light's, or the one of a side of a PointLight's.
    mesh.onBeforeShadow = (_renderer, _scene, camera) => mesh.show(camera, this.copies)
    mesh.onAfterShadow = () => {
      mesh.count = 0
    }
    return mesh
  }

  /** Works out where each copy is and what holds them all, which is what the editor frames and outlines. */
  private arrange(): void {
    const ball = this.bounds.getBoundingSphere(new THREE.Sphere())
    this.copies = this.places.map((place) => placedCopy(place, ball))
    const around = new THREE.Box3()
    for (const { matrix } of this.copies) around.union(this.bounds.clone().applyMatrix4(matrix))
    for (const mesh of [...this.seen, ...this.casting]) mesh.boundingBox = around
    this.count.total = this.places.length
    this.count.drawn = 0
  }

  private removeMeshes(): void {
    for (const mesh of [...this.seen, ...this.casting]) {
      mesh.removeFromParent()
      mesh.dispose()
    }
    this.seen = []
    this.casting = []
  }

  private freeParts(): void {
    for (const part of this.parts) part.dispose()
    this.parts = []
  }
}
