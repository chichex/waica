// Draws the copies of a Model (issue #482, ADR 0078): one draw call for each of its materials, of the copies alone that
// what is being drawn can see.
import * as THREE from 'three/webgpu'
import { eulerOf } from './entity-transform.js'
import { frustumOf } from './in-view.js'
import type { CopyPlace } from './model-copies.js'
import { joinModelParts, type ModelPart } from './model-parts.js'
import { readyVersion, versionAt, type DrawnCopies, type VersionLimits, type VersionPlace } from './model-versions.js'
import { windReach } from './model-wind.js'

/** How many copies a Model has, and how many of them the camera saw in the last frame that drew it, in any version. */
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
export class CopiesMesh extends THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material> {
  /** The copy whose matrix each place of the buffer holds. */
  private readonly held: PlacedCopy[] = []
  /**
   * On a mesh that casts the shadows of copies, a number that changes with what it casts: a still shadow (ADR 0090)
   * asks it, not the instance buffer, which every map writes. Null on the one the camera draws.
   */
  castRevision: (() => number) | null = null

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
    // The balls are of the copies standing still.
    const reach = windReach(this)
    const around = new THREE.Sphere()
    const seen = copies.filter(({ ball }) => frustum.intersectsSphere(around.set(ball.center, ball.radius + reach)))
    for (const copy of seen) copy.ahead = -center.copy(copy.ball.center).applyMatrix4(toCamera).z
    const way = this.material.transparent ? -1 : 1
    return seen.sort((one, other) => way * (one.ahead - other.ahead))
  }
}

/** What a version of the model asks of the drawing it belongs to. */
interface VersionHost {
  readonly root: THREE.Object3D
  /** Whether the copy at this place of the list draws the version now. */
  has(copy: number): boolean
  /** Whether every copy does, as when there is no other version. */
  hasAll(): boolean
  /** The camera saw another number of its copies, maybe. */
  counted(): void
  /** Another number each time the copies moved, changed version or got a file to draw. */
  revision(): number
}

/**
 * What draws one version of the model, at the copies that have it now. Each
 * material has two meshes over one geometry, one that the camera draws and one
 * for the shadow maps: three draws the maps in the middle of the camera's
 * pass, and on WebGPU a buffer written for a light would show its copies in
 * the frame too. The second one has no copies but while a map is being drawn,
 * so the camera draws none of it.
 */
class VersionCopies {
  /** How many of its copies the camera saw. */
  drawn = 0
  private copies: readonly PlacedCopy[] = []
  private readonly parts: readonly ModelPart[]
  /** The box around the model, in its own frame. */
  private readonly bounds: THREE.Box3
  /** How many copies the meshes have room for: a buffer never grows. */
  private capacity = 0
  private seen: CopiesMesh[] = []
  private casting: CopiesMesh[] = []

  /** `model` is only read: the geometry of the copies is their own, and the materials are its. */
  constructor(model: THREE.Object3D, private readonly host: VersionHost, private shadows: CopiesShadows) {
    this.parts = joinModelParts(model)
    this.bounds = new THREE.Box3().setFromObject(model, true)
  }

  place(places: readonly CopyPlace[]): void {
    // Twice the room at least, so a game that adds copies one by one does not make new meshes for each.
    if (places.length > this.capacity) this.makeRoom(Math.max(places.length, this.capacity * 2))
    this.arrange(places)
  }

  takePart(shadows: CopiesShadows): void {
    this.shadows = shadows
    for (const mesh of this.casting) mesh.visible = shadows.cast
    // Both the same: three builds another shader for a mesh that receives shadows than for one that does not.
    for (const mesh of [...this.seen, ...this.casting]) mesh.receiveShadow = shadows.receive
  }

  dispose(): void {
    this.removeMeshes()
    for (const part of this.parts) part.dispose()
  }

  /** The copies that draw this version now. */
  private own(): readonly PlacedCopy[] {
    return this.host.hasAll() ? this.copies : this.copies.filter((_, copy) => this.host.has(copy))
  }

  private makeRoom(capacity: number): void {
    this.removeMeshes()
    this.capacity = capacity
    this.seen = this.parts.map((part) => this.seenMesh(part, capacity))
    this.casting = this.parts.map((part) => this.castingMesh(part, capacity))
    for (const mesh of [...this.seen, ...this.casting]) this.host.root.add(mesh)
    this.takePart(this.shadows)
  }

  private seenMesh(part: ModelPart, capacity: number): CopiesMesh {
    const mesh = new CopiesMesh(part, capacity)
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      mesh.show(camera, this.own())
      this.drawn = mesh.count
      this.host.counted()
    }
    return mesh
  }

  private castingMesh(part: ModelPart, capacity: number): CopiesMesh {
    const mesh = new CopiesMesh(part, capacity)
    mesh.castShadow = true
    mesh.castRevision = () => this.host.revision()
    // The camera of the map: a light's, or the one of a side of a PointLight's.
    mesh.onBeforeShadow = (_renderer, _scene, camera) => mesh.show(camera, this.own())
    mesh.onAfterShadow = () => {
      mesh.count = 0
    }
    return mesh
  }

  /** Works out where each copy is and what holds them all, which is what the editor frames and outlines. */
  private arrange(places: readonly CopyPlace[]): void {
    const ball = this.bounds.getBoundingSphere(new THREE.Sphere())
    this.copies = places.map((place) => placedCopy(place, ball))
    const around = new THREE.Box3()
    for (const { matrix } of this.copies) around.union(this.bounds.clone().applyMatrix4(matrix))
    for (const mesh of [...this.seen, ...this.casting]) mesh.boundingBox = around
    this.drawn = 0
  }

  private removeMeshes(): void {
    for (const mesh of [...this.seen, ...this.casting]) {
      mesh.removeFromParent()
      mesh.dispose()
    }
    this.seen = []
    this.casting = []
  }
}

/**
 * The copies of a Model under its root. `place` says where they are and `draw`
 * what each one is, in any order: a file arrives after its places. With
 * lighter versions, `choose` gives each copy one of them before every frame.
 */
export class CopiesDrawing {
  readonly count = { total: 0, drawn: 0 }
  private places: readonly CopyPlace[] = []
  private readonly versions = new Map<number, VersionCopies>()
  /** The version each copy is far enough for, by its place in the list: whatever moves the copies or arrives, it stays until the next choice. */
  private chosen: readonly VersionPlace[] = []
  private revision = 0

  constructor(private readonly root: THREE.Object3D, private shadows: CopiesShadows) {}

  /** Puts the copies in these places, instead of wherever there were any. */
  place(places: readonly CopyPlace[]): void {
    this.places = places
    this.revision += 1
    this.count.total = places.length
    for (const copies of this.versions.values()) copies.place(places)
    this.recount()
  }

  /** Makes `model` one version of every copy: with no other, the one that all of them draw. */
  draw(model: THREE.Object3D, version = 0): void {
    this.versions.get(version)?.dispose()
    // A file that arrives takes its copies from the version they drew while waiting for it.
    this.revision += 1
    const host: VersionHost = { root: this.root, has: (copy) => this.versionOf(copy) === version, hasAll: () => version === 0 && this.chosen.length === 0, counted: () => this.recount(), revision: () => this.revision }
    const copies = new VersionCopies(model, host, this.shadows)
    this.versions.set(version, copies)
    copies.place(this.places)
    this.recount()
  }

  /** Gives each copy the version for its own distance from `eye`, in the world, and counts them. */
  choose(eye: THREE.Vector3, limits: VersionLimits): DrawnCopies {
    this.root.updateWorldMatrix(true, false)
    const origin = new THREE.Vector3()
    const before = this.chosen
    this.chosen = this.places.map(({ position }, copy) => {
      const distance = origin.set(...position).applyMatrix4(this.root.matrixWorld).distanceTo(eye)
      return versionAt(distance, limits, before[copy])
    })
    if (this.chosen.some((version, copy) => version !== before[copy])) this.revision += 1
    const drawn = this.places.map((_, copy) => this.versionOf(copy))
    const countOf = (version: VersionPlace): number => drawn.filter((each) => each === version).length
    return { versions: [0, ...limits.starts].map((_, version) => countOf(version)), none: countOf(null) }
  }

  takePart(shadows: CopiesShadows): void {
    this.shadows = shadows
    for (const copies of this.versions.values()) copies.takePart(shadows)
  }

  dispose(): void {
    for (const copies of this.versions.values()) copies.dispose()
    this.versions.clear()
  }

  /** The version a copy draws, null for none. */
  private versionOf(copy: number): VersionPlace {
    const chosen = this.chosen[copy]
    return readyVersion(chosen === undefined ? 0 : chosen, this.isReady)
  }

  private readonly isReady = (version: number): boolean => this.versions.has(version)

  private recount(): void {
    this.count.drawn = [...this.versions.values()].reduce((sum, { drawn }) => sum + drawn, 0)
  }
}
