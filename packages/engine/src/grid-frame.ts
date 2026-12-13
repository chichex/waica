import * as THREE from 'three/webgpu'

const origin = new THREE.Vector3()

/**
 * The frame a Tilemap's art hangs in, under its entity's node: it stands at
 * the node's world position but never turns or scales with it (issue #386,
 * ADR 0064). A Tilemap's cells, Solids, cell queries and light occluders lie
 * on its grid at `origin + column * cellSize` whatever its entity's scale and
 * rotation, so its mesh and Tall Tiles draw on that grid too, a Child of a
 * scaled, turned or mirrored Parent included (its node holds the world scale
 * and rotation, ADR 0050). It is no Group, so three still draws what hangs
 * from it in the group order of its entity's node.
 */
export class GridFrame extends THREE.Object3D {
  /** three's render-time pass: this frame from its parent's world position, then everything under it. */
  override updateMatrixWorld(): void {
    this.placeAtParentOrigin()
    for (const child of this.children) child.updateMatrixWorld(true)
  }

  /** three's on-demand update (a world position read, a bounding box): the same placement. */
  override updateWorldMatrix(updateParents: boolean, updateChildren: boolean): void {
    if (updateParents) this.parent?.updateWorldMatrix(true, false)
    this.placeAtParentOrigin()
    if (updateChildren) for (const child of this.children) child.updateWorldMatrix(false, true)
  }

  /** Its world matrix: its own transform, moved to where its parent's origin stands, without the parent's rotation or scale. */
  private placeAtParentOrigin(): void {
    if (this.matrixAutoUpdate) this.updateMatrix()
    if (this.parent) origin.setFromMatrixPosition(this.parent.matrixWorld)
    else origin.set(0, 0, 0)
    this.matrixWorld.makeTranslation(origin).multiply(this.matrix)
    this.matrixWorldNeedsUpdate = false
  }
}
