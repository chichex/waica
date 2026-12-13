import { bodyLayout } from './collision-body.js'
import { RigidBody } from './components/rigid-body.js'
import { Solid } from './components/solid.js'
import type { Entity } from './entity.js'
import { attachedChildren, childTarget, parentOf, placeChild, type LocalTransform } from './entity-hierarchy.js'
import { isMirrored, mirroredAt } from './entity-mirror.js'
import type { Game } from './game.js'
import { moveSolid } from './solid-move.js'

/** Which resolution an entity was last placed in, so each is placed once per resolution, after its parent. */
const placedIn = new WeakMap<Entity, number>()
let resolutions = 0

/**
 * Moves a child's Solid to where its box stands once the child is at
 * `target`: by its entity's move plus the turn of its offsets when the child
 * crosses into a mirrored frame (ADR 0062), so the box carries what stands on
 * it the whole way.
 */
function carrySolid(child: Entity, solid: Solid, target: LocalTransform): void {
  const from = bodyLayout(solid, isMirrored(child))
  const to = bodyLayout(solid, mirroredAt(child, target.scale.x))
  moveSolid(
    solid,
    target.position.x + to.offsetX - (child.position.x + from.offsetX),
    target.position.y + to.offsetY - (child.position.y + from.offsetY),
  )
}

/**
 * Places one child after its parent. A child with a Rigid Body is left where
 * Rapier puts it. With `carry`, a child with a Solid moves through `moveSolid`,
 * carrying and pushing the bodies around it as any moving Solid (ADR 0042).
 */
function place(child: Entity, carry: boolean, resolution: number): void {
  if (placedIn.get(child) === resolution) return
  placedIn.set(child, resolution)
  const parent = parentOf(child)
  if (!parent || child.has(RigidBody)) return
  place(parent, carry, resolution)
  const target = childTarget(child)
  if (!target) return
  const solid = carry ? child.get(Solid) : undefined
  if (solid) carrySolid(child, solid, target)
  placeChild(child, target)
}

/**
 * Resolves every attached child's world transform from its parent's (ADR
 * 0050): each child is placed after its parent, children in the order they
 * were attached, so the same scene resolves the same way on every run. A
 * Simulation Step resolves with `carry` after its component updates and again
 * after the physics step; a frame resolves without it before it is drawn, so
 * a parent moved outside a step (the editor dragging it) draws its children
 * with it.
 */
export function resolveTransforms(game: Game, carry = false): void {
  const children = attachedChildren(game)
  if (children.size === 0) return
  resolutions += 1
  for (const child of children) place(child, carry, resolutions)
}
