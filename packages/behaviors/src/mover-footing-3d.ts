import type { Point3d } from '@waica/engine'
import type { MoverSample } from './mover-neighbors-3d.js'

/** A decision shares this allowance across all its candidate lean directions. */
export const FOOTING_WORK = 32

/** End-of-step footing hypotheses share a single navigation terrain budget. */
export function moverFooting({ entity, feet, at, radius, top }: MoverSample) {
  const terrain = entity.game.physics.world?.navigationTerrain()
  if (!terrain) return undefined
  terrain.limitWork(FOOTING_WORK)
  return {
    get exhausted() { return terrain.exhausted },
    supports(next: Point3d): boolean {
      return terrain.walkFooting(entity, { at: next, feet: feet + next.y - at.y, radius, height: top - feet })
    },
  }
}
