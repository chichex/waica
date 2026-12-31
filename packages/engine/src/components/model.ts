import * as THREE from 'three/webgpu'
import { assetName } from '../assets/asset-names.js'
import type { ModelHandle } from '../assets/model-cache.js'
import { Component, type ComponentSpace, type ParamSpec } from '../component.js'
import { CopiesDrawing, type ModelCopyCount } from '../model-copies-mesh.js'
import { readModelCopies, type CopyPlace, type ModelCopy } from '../model-copies.js'
import { hasSkin, leavesSomethingOut } from '../model-parts.js'
import { reportRejection } from '../report-rejection.js'
import { normalizeShadowBoolean } from '../scene-shadows.js'

export type ModelShape = 'box' | 'sphere' | 'plane'

const SHAPES: readonly ModelShape[] = ['box', 'sphere', 'plane']

/** A primitive Model's mesh and the geometry and material this Model created for it (and so disposes). */
interface Primitive {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardNodeMaterial>
}

/** One unit of the shape: a box of side 1, a sphere of diameter 1, a plane of side 1 lying flat on the ground (normal up). */
function primitiveGeometry(shape: ModelShape): THREE.BufferGeometry {
  switch (shape) {
    case 'sphere':
      return new THREE.SphereGeometry(0.5, 32, 16)
    case 'plane':
      return new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    case 'box':
      return new THREE.BoxGeometry(1, 1, 1)
  }
}

/**
 * A 3D thing an entity draws (3D scenes, ADR 0027): a glTF/glb from `src`
 * (a `waica:` uri or a project path, loaded once through `game.assets`) or a
 * primitive `shape` of a `color` and a uniform `size`. With both, `src` wins.
 * Its root hangs under the entity's node, so the entity's position, rotation
 * and scale place it; the glTF keeps the materials it ships with, a
 * primitive has a standard (lit) node material. `color` and `size` follow the
 * inspector live; a new `src` or `shape` rebuilds the content. Destroying it
 * removes the root and disposes only what it created — never the cached glTF.
 * In a 2D scene it creates nothing (`validate_project` reports it).
 *
 * With `copies` it draws that same content many times, once at each place, in
 * one draw call per material (issue #482, ADR 0078). The copies are lit and
 * shadowed like it and nothing more: no entity, animation, click or Collider.
 */
export class Model extends Component {
  static override componentName = 'Model'
  static override space: ComponentSpace = '3d'
  static override params = {
    src: { label: 'Model file', kind: 'model' },
    shape: { label: 'Shape', options: [...SHAPES] },
    color: { label: 'Color', kind: 'color' },
    size: { label: 'Size', min: 0.01, step: 0.1 },
    castShadows: { label: 'Cast shadows' },
    receiveShadows: { label: 'Receive shadows' },
  } satisfies Record<string, ParamSpec>
  static override transient = ['root', 'handle', 'copyCount']

  /** What this Model draws, under the entity's node; null until it is ready. The Pointer ray-casts against it, its copies apart. */
  root: THREE.Group | null = null
  /**
   * The handle of the glTF it draws (issue #166 CA-6): `handle.root` is the
   * child of `root`, `handle.animations` its clips once settled — what an
   * Animator beside it plays. Null for a primitive, for copies, in a 2D scene
   * and before the component is ready; replaced on every rebuild.
   */
  handle: ModelHandle | null = null
  /** How many copies it has and how many the camera saw in the last frame, for `inspect_runtime`; null while it draws one model. */
  copyCount: ModelCopyCount | null = null

  private _src = ''
  private _shape: ModelShape = 'box'
  private _color = 0xffffff
  private _size = 1
  private _castShadows = true
  private _receiveShadows = true
  private _primitive: Primitive | null = null
  private _copies: string | readonly ModelCopy[] = ''
  private _places: readonly CopyPlace[] = []
  private _drawing: CopiesDrawing | null = null
  /** The last problem warned of, so a game that assigns the same wrong copies at every step does not fill the console. */
  private _warned: string | null = null
  /** The file being drawn, whether it is under `root` or its copies are. */
  private _file: ModelHandle | null = null

  /** A `waica:` uri or project path to a `.glb` / `.gltf`; empty draws the primitive `shape`. */
  get src(): string {
    return this._src
  }
  set src(value: string) {
    this._src = value
    this.rebuild()
  }

  get shape(): ModelShape {
    return this._shape
  }
  set shape(value: ModelShape) {
    this._shape = SHAPES.includes(value) ? value : 'box'
    this.rebuild()
  }

  /** `0xrrggbb` of a primitive. */
  get color(): number {
    return this._color
  }
  set color(value: number) {
    this._color = value
    this._primitive?.mesh.material.color.setHex(value)
  }

  /** Uniform scale of a primitive: the box side, sphere diameter or plane side in world units. */
  get size(): number {
    return this._size
  }
  set size(value: number) {
    this._size = value
    if (!this._primitive) return
    this._primitive.mesh.scale.setScalar(value)
    this._drawing?.draw(this._primitive.mesh)
  }

  /**
   * Where the copies stand, in the entity's frame: the text of a scene file
   * (see `readModelCopies`) or, from code, a list. Assign another list to add,
   * move or remove copies; a change inside the one assigned is not seen. An
   * empty text, the default, draws the one model; an empty list is no copy at
   * all and draws nothing. A malformed value warns, and counts as an empty list.
   */
  get copies(): string | readonly ModelCopy[] {
    return this._copies
  }
  set copies(value: string | readonly ModelCopy[]) {
    const { places, problem } = readModelCopies(value)
    if (problem !== this._warned) {
      this._warned = problem
      if (problem !== null) this.warnNoCopies(problem)
    }
    const wasOne = this.drawsOne
    this._copies = problem === null ? value : []
    this._places = places
    if (this.drawsOne === wasOne) this._drawing?.place(places)
    else this.rebuild()
  }

  /** Whether this Model's meshes cast shadows; only false opts out. */
  get castShadows(): boolean {
    return this._castShadows
  }
  set castShadows(value: unknown) {
    this._castShadows = normalizeShadowBoolean(value)
    this.applyShadowFlags()
  }

  /** Whether this Model's meshes receive shadows; only false opts out. */
  get receiveShadows(): boolean {
    return this._receiveShadows
  }
  set receiveShadows(value: unknown) {
    this._receiveShadows = normalizeShadowBoolean(value)
    this.applyShadowFlags()
  }

  override onReady(): void {
    // Draws only in a 3D scene, like Sun and PointLight: 2.5D is a later block, and a lit-less mesh would come out black.
    if (this.game.space !== '3d') return
    this.root = new THREE.Group()
    this.root.name = 'waica:model'
    this.entity.node.add(this.root)
    this.build()
  }

  override onDestroy(): void {
    this.clear()
    this.root?.removeFromParent()
  }

  /** Whether it draws the one model and not its copies: only an empty text says so. */
  private get drawsOne(): boolean {
    return this._copies === ''
  }

  private warnNoCopies(why: string): void {
    console.warn(`[waica] "${this.entity.name}": no copy of its Model is drawn: ${why}`)
  }

  private build(): void {
    if (!this.root) return
    if (!this.drawsOne) {
      this._drawing = new CopiesDrawing(this.root, { cast: this._castShadows, receive: this._receiveShadows })
      this._drawing.place(this._places)
      this.copyCount = this._drawing.count
    }
    if (this._src) this.buildFile(this.root)
    else this.buildPrimitive(this.root)
    this.game.physics.modelChanged(this.entity)
  }

  private buildFile(root: THREE.Group): void {
    const file = this.game.assets.model(this._src)
    this._file = file
    if (!this._drawing) {
      this.handle = file
      root.add(file.root)
    }
    // A cache hit inserts its clone one microtask before settled reactions;
    // apply on insertion so Assets Ready already exposes the latest flags,
    // and the body of a Collider that takes its shape from the file.
    const arrived = (): void => {
      if (this._file !== file) return
      if (this._drawing) this.copyFile(this._drawing, file.root)
      this.applyShadowFlags()
      this.game.physics.modelChanged(this.entity)
    }
    file.root.addEventListener('childadded', arrived)
    reportRejection(
      file.settled.finally(() => {
        file.root.removeEventListener('childadded', arrived)
        // A file that failed inserts nothing: its Collider hears of it here.
        if (this._file === file) this.game.physics.modelChanged(this.entity)
      }),
      'model file settle',
    )
  }

  /** Copies a file that has arrived. One with a skeleton has none: a copy would stand still in the pose the file was built in. */
  private copyFile(drawing: CopiesDrawing, file: THREE.Group): void {
    if (hasSkin(file)) {
      this.warnNoCopies(`"${assetName(this._src)}" has a skeleton, and copies are not animated`)
      return
    }
    if (leavesSomethingOut(file)) {
      console.warn(`[waica] "${this.entity.name}": the copies of "${assetName(this._src)}" leave out its lines, points, morph targets or GPU instances`)
    }
    drawing.draw(file)
  }

  private buildPrimitive(root: THREE.Group): void {
    const material = new THREE.MeshStandardNodeMaterial({ color: this._color })
    const mesh = new THREE.Mesh(primitiveGeometry(this._shape), material)
    mesh.scale.setScalar(this._size)
    mesh.castShadow = this.castShadows
    mesh.receiveShadow = this.receiveShadows
    this._primitive = { mesh }
    if (this._drawing) this._drawing.draw(mesh)
    else root.add(mesh)
  }

  private rebuild(): void {
    if (!this.root) return
    this.clear()
    this.build()
  }

  /** Participation belongs to this Model's meshes, never their shared glTF resources. */
  private applyShadowFlags(): void {
    if (this._drawing) {
      this._drawing.takePart({ cast: this._castShadows, receive: this._receiveShadows })
      return
    }
    this.root?.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      object.castShadow = this._castShadows
      object.receiveShadow = this._receiveShadows
    })
  }

  /** Retire clone-local render state; shared glTF geometry/materials stay cache-owned. */
  private clear(): void {
    this._drawing?.dispose()
    this._drawing = null
    this.copyCount = null
    this._file = null
    for (const child of this.root?.children ?? []) child.traverse((object) => object.dispose())
    this.root?.clear()
    this.handle = null
    if (!this._primitive) return
    this._primitive.mesh.geometry.dispose()
    this._primitive.mesh.material.dispose()
    this._primitive = null
  }
}
