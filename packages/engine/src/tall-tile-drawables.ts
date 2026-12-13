import * as THREE from 'three/webgpu'
import type { YSortEntry } from './render-sort.js'
import type { SpriteBatchKey } from './sprite-batch.js'
import { spriteInstanceOf, type SpriteBatches } from './sprite-batches.js'
import type { TallTilePlacement, TallTileQuad } from './tall-tile-layout.js'

/** A sheet cell's map UV transform: what a texture's repeat and offset would be to show only that cell. */
export interface TallTileUv {
  repeat: THREE.Vector2
  offset: THREE.Vector2
}

/**
 * How a Tilemap's Tall Tiles draw: as instances of the Sprite Batch of their
 * key, tinted `color`; or, with the scene's batching off, as one mesh each
 * sharing the Tilemap's own material.
 */
export type TallTileArt =
  | { batches: SpriteBatches; key: SpriteBatchKey; color: number }
  | { material: THREE.Material }

/** Everything a rebuild needs besides the placements. */
export interface TallTileBuild {
  art: TallTileArt
  uvOf: (sheetTile: number) => TallTileUv
  /** The tallLayer band, where the quads stand until a y-sort pass moves them. */
  layer: number
}

/** A unit quad whose UVs show one sheet cell, for a mesh drawn on its own. */
function quadGeometry(uv: TallTileUv): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(1, 1)
  const uvs = geometry.getAttribute('uv') as THREE.BufferAttribute
  for (let index = 0; index < uvs.count; index++) {
    uvs.setXY(index, uvs.getX(index) * uv.repeat.x + uv.offset.x, uvs.getY(index) * uv.repeat.y + uv.offset.y)
  }
  return geometry
}

/**
 * The drawn quads of one Tilemap's Tall Tiles (ADR 0041), under its Grid
 * Frame (ADR 0064). Each quad is a Sprite Batch instance whose hidden anchor
 * carries its placement, so the frame orders it on the CPU with every sprite
 * and batches it with its neighbours of the same art; with batching off it is
 * a mesh of its own. All the quads of one placement share the z of its y-sort
 * entry.
 */
export class TallTileDrawables {
  private quads: THREE.Mesh[][] = []
  private entries: YSortEntry[] = []
  private anchorYs: number[] = []

  constructor(private readonly parent: THREE.Object3D) {}

  /** Replaces every quad with those of `placements`. */
  rebuild(placements: readonly TallTilePlacement[], build: TallTileBuild): void {
    this.clear()
    const z = build.layer * 0.01
    this.quads = placements.map((placement) =>
      placement.quads.map((quad) => this.place(this.quadObject(build, quad), quad, z)),
    )
    this.anchorYs = placements.map((placement) => placement.anchorY)
    this.entries = placements.map(() => ({ layer: build.layer, y: 0 }))
  }

  /** One y-sort entry per Tall Tile, at its anchor below a node standing at `nodeY`. */
  ySortEntries(nodeY: number): readonly YSortEntry[] {
    for (const [index, entry] of this.entries.entries()) entry.y = nodeY + (this.anchorYs[index] ?? 0)
    return this.entries
  }

  /** The y-sort pass's z for each Tall Tile, in the order of ySortEntries. */
  setSortZs(values: readonly number[]): void {
    for (const [index, quads] of this.quads.entries()) {
      const z = values[index]
      if (z === undefined) throw new Error(`Tilemap has no y-sort value for Tall Tile ${index}`)
      for (const quad of quads) quad.position.z = z
    }
  }

  setSortZ(z: number): void {
    for (const quads of this.quads) for (const quad of quads) quad.position.z = z
  }

  /** Releases every instance and removes every mesh; the Tilemap's shared material is its own to dispose. */
  clear(): void {
    for (const quads of this.quads) {
      for (const quad of quads) {
        const instance = spriteInstanceOf(quad)
        if (instance) {
          instance.release()
          continue
        }
        quad.removeFromParent()
        quad.geometry.dispose()
      }
    }
    this.quads = []
    this.entries = []
    this.anchorYs = []
  }

  private quadObject(build: TallTileBuild, quad: TallTileQuad): THREE.Mesh {
    const uv = build.uvOf(quad.sheetTile)
    const { art } = build
    if ('material' in art) return new THREE.Mesh(quadGeometry(uv), art.material)
    const instance = art.batches.attach(art.key)
    instance.color.setHex(art.color)
    instance.uvSource = uv
    return instance.anchor
  }

  private place(object: THREE.Mesh, quad: TallTileQuad, z: number): THREE.Mesh {
    object.position.set(quad.x, quad.y, z)
    object.scale.set(quad.width, quad.height, 1)
    this.parent.add(object)
    return object
  }
}
