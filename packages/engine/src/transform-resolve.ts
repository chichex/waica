import { RigidBody } from './components/rigid-body.js'
import { Solid } from './components/solid.js'
import type { Entity } from './entity.js'
import { attachedChildren, childTarget, parentOf, placeChild } from './entity-hierarchy.js'
import type { Game } from './game.js'
import { moveSolid } from './solid-move.js'

/** Which resolution an entity was last placed in, so each is placed once per resolution, after its parent. */
const placedIn = new WeakMap<Entity, number>()
let resolutions = 0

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
  if (solid) moveSolid(solid, target.position.x - child.position.x, target.position.y - child.position.y)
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
