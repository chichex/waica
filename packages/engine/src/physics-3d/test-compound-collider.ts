// Test support for the Colliders of several shapes (issue #472), excluded from
// builds: a table, the thing that takes more than one.
import type { ExtraColliderShape } from '../components/collider-shapes.js'
import type { SceneComponentJson, SceneEntityJson } from '../scene.js'

type Point = [number, number, number]

/** How thick the top of a table is, and how wide each of its legs. */
export const THICK = 0.2

/** The four legs of a table: boxes from the floor to under its top. */
export function legsOf(width: number, height: number): ExtraColliderShape[] {
  const [side, tall] = [(width - THICK) / 2, height - THICK]
  return [[-side, -side], [-side, side], [side, -side], [side, side]].map(([x = 0, z = 0]) => ({ size: [THICK, tall, THICK], offset: [x, tall / 2, z] }))
}

/**
 * A table of one entity, whose position is on the floor between its legs: its
 * top, whose upper face is `height` up, is the Collider's own shape.
 */
export function table(
  name: string,
  { position = [0, 0, 0], width = 2, height = 1.1, extra = [], ...collider }: { position?: Point; width?: number; height?: number; extra?: SceneComponentJson[] } & Record<string, unknown> = {},
): SceneEntityJson {
  const top = { size: [width, THICK, width], offset: [0, height - THICK / 2, 0] }
  return { name, position, components: [{ type: 'Collider', props: { ...top, shapes: legsOf(width, height), ...collider } }, ...extra] }
}
