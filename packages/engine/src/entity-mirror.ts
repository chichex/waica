import { isClipTarget } from './animation/clip-target.js'
import type { Entity } from './entity.js'

/**
 * Whether a 2D entity's Clip Target draws flipped now: the directional
 * contract's mirror, as `setFlipX` left it (ADR 0060).
 */
export function drawsFlipped(entity: Entity): boolean {
  return entity.components.find(isClipTarget)?.flipX === true
}

/**
 * Whether a 2D entity would be mirrored at the world x scale `scaleX`: a
 * negative one, or its Clip Target drawn flipped, but not both, since the
 * two mirrors cancel where it draws (ADR 0060, ADR 0062).
 */
export function mirroredAt(entity: Entity, scaleX: number): boolean {
  // XOR: a negative scale and a flip each mirror; together they cancel.
  return (scaleX < 0) !== drawsFlipped(entity)
}

/**
 * Whether a 2D entity is mirrored now (ADR 0062): its world x scale is
 * negative (the platformer motor's turn, a Child of a flipped Parent) or its
 * Clip Target draws flipped (a directional clip's mirror), but not both. It
 * then draws mirrored, its Children hang in a mirrored frame (ADR 0060), and
 * its Hitbox, Solid and DynamicBody read their offset and polygon mirrored
 * across its origin.
 */
export function isMirrored(entity: Entity): boolean {
  return mirroredAt(entity, entity.scale.x)
}
