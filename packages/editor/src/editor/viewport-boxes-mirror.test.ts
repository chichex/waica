import { Entity, Hitbox, type CollisionPoint, type Game } from '@waica/engine'
import { describe, expect, it, vi } from 'vitest'
import { beginHandleDrag, beginOutlineDrag, commitBoxDrag, dragBox, type BoxDrag } from './viewport-box-gesture'
import { boxCenter, boxHandlePoints, boxRenderPoints, entityBounds, findBox, handleCorner, type LiveBox } from './viewport-boxes'
import type { ViewportLive } from './viewport-live'

// Issue #378, ADR 0062: the engine reads a collision box's x offset and
// polygon mirrored while its entity is mirrored, so the editor draws and
// edits the box where it collides, and writes back the authored values.

const RAMP: CollisionPoint[] = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]]

/** A Hitbox on an entity at x 2 placed with a negative x scale, the way a mirrored prop is. */
function mirrored(props: object): { entity: Entity; comp: LiveBox; game: Game } {
  const entity = new Entity({} as unknown as Game, 'probe')
  entity.components.push(Object.assign(new Hitbox(), props))
  entity.position.set(2, 0, 0)
  entity.scale.set(-1, 1, 1)
  const box = findBox(entity, ['Hitbox'])
  if (!box) throw new Error('the probe has no box')
  return { entity, comp: box.comp, game: { find: () => entity } as unknown as Game }
}

const LIVE = { scene: { waicaScene: 3, entities: [] }, grid: { type: 'square', show: false, snap: false, size: 1 } } as unknown as ViewportLive

/** Drags `drag` to `point` and returns what the release commits. */
function release(game: Game, drag: BoxDrag, point: CollisionPoint) {
  dragBox({ game, live: LIVE }, drag, { point, shiftKey: false })
  const commits = { onBoxMoved: vi.fn(), onBoxResized: vi.fn(), onPolygonChanged: vi.fn() }
  commitBoxDrag(game, drag, commits)
  return commits
}

describe('a collision box on a mirrored entity, in the editor (ADR 0062)', () => {
  it('draws its offset and polygon mirrored, where the engine collides with it', () => {
    const { entity, comp } = mirrored({ shape: 'polygon', width: 1, height: 1, offsetX: 0.5, points: RAMP })
    expect(boxCenter(entity, comp, 'collision', null)).toEqual([1.5, 0])
    expect(boxRenderPoints(entity, comp, 'collision', null, true)).toEqual([[2, -0.5], [1, -0.5], [1, 0.5]])
    expect(entityBounds(entity, null).centerX).toBe(-0.5)
  })

  it('moved by its outline, writes the offset that puts it there', () => {
    const { game } = mirrored({ width: 1, height: 1, offsetX: 0.5 })
    const drag = beginOutlineDrag({ name: 'probe', compType: 'Hitbox', role: 'collision', center: [1.5, 0] }, [1.5, 0])
    expect(release(game, drag, [1, 0.25]).onBoxMoved).toHaveBeenCalledWith('probe', 'Hitbox', [1, 0.25])
  })

  it('resized by a corner, pins the corner across from the one it drew there', () => {
    const { entity, comp, game } = mirrored({ width: 1, height: 1, offsetX: 0.5 })
    // Handle 1 is the authored bottom right, drawn at the bottom left (1, -0.5) once mirrored.
    expect(boxRenderPoints(entity, comp, 'collision', null, true)[1]).toEqual([1, -0.5])
    const corner = handleCorner(boxHandlePoints(comp, 'collision'), 1)
    const drag = beginHandleDrag(game, LIVE, { kind: 'box', name: 'probe', compType: 'Hitbox', role: 'collision', corner })
    if (!drag) throw new Error('no drag began')
    expect(release(game, drag, [0, -0.5]).onBoxResized).toHaveBeenCalledWith('probe', 'Hitbox', [2, 1], [1, 0])
  })

  it('moves a polygon point to where it is dragged, written as the point it mirrors from', () => {
    const { game } = mirrored({ shape: 'polygon', width: 1, height: 1, offsetX: 0.5, points: RAMP })
    const drag: BoxDrag = { kind: 'polygon', name: 'probe', compType: 'Hitbox', role: 'collision', point: 0 }
    expect(release(game, drag, [2.5, -0.5]).onPolygonChanged).toHaveBeenCalledWith('probe', 'Hitbox', [[-1, -0.5], [0.5, -0.5], [0.5, 0.5]])
  })
})
