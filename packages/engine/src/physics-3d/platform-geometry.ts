import type { BodyRecord } from './body-sync.js'
import type { RapierCollider } from './rapier-module.js'

export interface PlatformPosition {
  x: number
  y: number
  z: number
}

export interface Impact {
  fraction: number
  normal: PlatformPosition
}

export interface SweepMotion {
  delta: PlatformPosition
  start?: PlatformPosition
  gap?: number
}

export interface PosedShape {
  shape: RapierCollider['shape']
  rotation: ReturnType<RapierCollider['rotation']>
  at: PlatformPosition
}

export const STILL: PlatformPosition = { x: 0, y: 0, z: 0 }
export const TOUCH = 1e-4
export const SUPPORT_GAP = 0.04
export const CHARACTER_SKIN = 0.011

export const add = (a: PlatformPosition, b: PlatformPosition): PlatformPosition => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
export const minus = (a: PlatformPosition, b: PlatformPosition): PlatformPosition => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
export const times = ({ x, y, z }: PlatformPosition, by: number): PlatformPosition => ({ x: x * by, y: y * by, z: z * by })
export const length = ({ x, y, z }: PlatformPosition): number => Math.hypot(x, y, z)
export const dot = (a: PlatformPosition, b: PlatformPosition): number => a.x * b.x + a.y * b.y + a.z * b.z
export const fitsRapier = ({ x, y, z }: PlatformPosition): boolean => [x, y, z].every((axis) => Number.isFinite(Math.fround(axis)))

export function rotate(v: PlatformPosition, q: { x: number; y: number; z: number; w: number }): PlatformPosition {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y
  const iy = q.w * v.y + q.z * v.x - q.x * v.z
  const iz = q.w * v.z + q.x * v.y - q.y * v.x
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  }
}

export function posed(shape: RapierCollider, offset: PlatformPosition): PosedShape {
  return { shape: shape.shape, rotation: shape.rotation(), at: add(shape.translation(), offset) }
}

/** A cast whose initial contact is tangent to the motion (or moving away) is not a stop. */
export function cast(a: PosedShape, b: PosedShape, { delta, gap = 0 }: SweepMotion): Impact | null {
  const hit = a.shape.castShape(a.at, a.rotation, delta, b.shape, b.at, b.rotation, STILL, gap, 1, false)
  if (!hit || hit.time_of_impact >= 1) return null
  const normal = rotate(hit.normal1, a.rotation)
  if (hit.time_of_impact <= TOUCH && dot(normal, delta) <= TOUCH * length(delta)) return null
  return { fraction: hit.time_of_impact, normal }
}

export function stoppedMove(record: BodyRecord, wanted: PlatformPosition, stop: Impact): PlatformPosition {
  const skin = record.kind === 'kinematic' ? CHARACTER_SKIN : TOUCH
  return times(wanted, Math.max(0, stop.fraction - skin / length(wanted)))
}

export function restsOn(foot: PosedShape, floor: PosedShape, up: number): boolean {
  const contact = floor.shape.contactShape(floor.at, floor.rotation, foot.shape, foot.at, foot.rotation, SUPPORT_GAP)
  return contact !== null && contact.distance >= -SUPPORT_GAP && contact.normal1.y >= up
}

/** How far back along its motion a shape is measured from, and how close to contact counts as touching. */
const STEP_BACK = 1e-3
const TOUCHING = 1e-5

/**
 * The normal out of `a` where it already touches `b` and would move into it along `motion`, or null.
 * Exactly in contact Rapier gives an arbitrary normal, and a cast from there reports nothing: measure from a step back.
 */
export function touchNormal(a: PosedShape, b: PosedShape, motion: PlatformPosition): PlatformPosition | null {
  const along = times(motion, 1 / length(motion))
  const contact = a.shape.contactShape(add(a.at, times(along, -STEP_BACK)), a.rotation, b.shape, b.at, b.rotation, 2 * STEP_BACK)
  // Still no clear distance from a step back: the motion slides along the contact, or the shapes overlap.
  if (!contact || contact.distance <= STEP_BACK / 100) return null
  const gap = contact.distance - STEP_BACK * dot(contact.normal1, along)
  return gap <= TOUCHING ? contact.normal1 : null
}
