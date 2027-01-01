// What the occluder grid of a 2D scene's light-map is built from: its Tilemaps, as they are in the game.
import { Tilemap } from './components/tilemap.js'
import type { Entity } from './entity.js'
import type { Game } from './game.js'
import type { OccluderSource } from './occluder-grid.js'
import { occluderRevision } from './scene-lighting.js'

/**
 * What the occluder grid is built from: the solid tiles' revision and every
 * Tilemap's origin, so moving a Tilemap rebuilds it too (review) — still
 * never per frame while nothing changes.
 */
export function occluderSignature(game: Game): string {
  const origins = occluderSources(game.entities).map(({ originX, originY }) => `${originX},${originY}`)
  return `${occluderRevision(game.lighting)}|${origins.join(';')}`
}

/** Every Tilemap of the scene as an occluder source (inference 8). */
export function occluderSources(entities: readonly Entity[]): OccluderSource[] {
  const sources: OccluderSource[] = []
  for (const entity of entities) {
    for (const component of entity.components) {
      if (!(component instanceof Tilemap)) continue
      sources.push({
        originX: entity.position.x,
        originY: entity.position.y,
        cellSize: component.cellSize,
        mapWidth: component.mapWidth,
        mapHeight: component.mapHeight,
        cells: component.cells,
        solidTiles: component.solidTiles,
      })
    }
  }
  return sources
}
