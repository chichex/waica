// Draws one version of a Model that has no copies, by its distance from the camera (issue #487, ADR 0082).
import * as THREE from 'three/webgpu'
import { isMesh } from './assets/model-geometry.js'
import { readyVersion, versionAt, type VersionLimits, type VersionPlace } from './model-versions.js'

/** What holds the lighter versions. No ray goes into it, so a click and the editor find a Model by its own file, whichever is drawn. */
class LighterVersions extends THREE.Group {
  /** three goes on into the children unless this is false; it does not look at `visible`. */
  override raycast(): boolean {
    return false
  }
}

/** The versions of a Model under its root: one is visible, or none when it is too far or its own file is not there. */
export class VersionSwitch {
  private readonly group = new LighterVersions()
  private readonly lighter = new Map<number, THREE.Object3D>()
  private current: VersionPlace = 0
  private showsOwn = true

  /** `own` is what the Model draws with no lighter version: the root of its file, or its shape. */
  constructor(private readonly root: THREE.Object3D, private readonly own: THREE.Object3D) {}

  /** Adds a lighter version, hidden until the camera is far enough. */
  draw(model: THREE.Object3D, version: number): void {
    model.visible = false
    this.lighter.set(version, model)
    this.group.add(model)
    if (!this.group.parent) this.root.add(this.group)
  }

  /** Shows the version for the distance from `eye` to the origin of the Model, in the world. */
  choose(eye: THREE.Vector3, limits: VersionLimits): number | 'none' {
    const distance = this.root.getWorldPosition(new THREE.Vector3()).distanceTo(eye)
    this.current = versionAt(distance, limits, this.current)
    const drawn = readyVersion(this.current, (version) => (version === 0 ? this.hasOwn() : this.lighter.has(version)))
    this.showOwn(drawn === 0)
    for (const [version, model] of this.lighter) model.visible = version === drawn
    return drawn ?? 'none'
  }

  /** Only when it changes: a game may hide the root of its Model's file on its own, and that has to last. */
  private showOwn(shows: boolean): void {
    if (shows === this.showsOwn) return
    this.showsOwn = shows
    this.own.visible = shows
  }

  /** The root of a file is empty until it arrives, and for good if it fails. */
  private hasOwn(): boolean {
    return isMesh(this.own) || this.own.children.length > 0
  }
}
