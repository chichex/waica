// Test support for the kinematic bodies that start inside something (issue
// #459), excluded from builds: the scene's walker and walls, and the checks on
// where the walker ends.
import { expect } from 'vitest'
import { RigidBody } from '../components/rigid-body.js'
import type { Entity } from '../entity.js'
import type { SceneEntityJson } from '../scene.js'
import type { PhysicsFixture } from '../test-physics-3d.js'
import { defined } from '../test-support.js'

export type Point = [number, number, number]
export type Props = Record<string, unknown>

/** Where the walker's centre rests on the floor: half its height, and twice the controller's skin of 0.01. */
export const REST = 0.92
/** The farthest from a wall's face a body that got out of it ends: the skin, and as much again. */
const NEAR = 0.02

/** A kinematic capsule of radius 0.4 and height 1.8, its centre at `position`. */
export function walker(position: Point, collider: Props = {}, rigid: Props = {}): SceneEntityJson {
  return {
    name: 'Walker',
    position,
    components: [
      { type: 'Collider', props: { shape: 'capsule', radius: 0.4, height: 1.8, ...collider } },
      { type: 'RigidBody', props: { type: 'kinematic', ...rigid } },
    ],
  }
}

/** A fixed box centred there; `props` are its Collider's. */
export const box = (name: string, position: Point, props: Props): SceneEntityJson => ({ name, position, components: [{ type: 'Collider', props }] })

/** What fills x from `west` to `east`, 8 long, standing on the floor: the west face of a wall is at `west`. */
export const wall = (west: number, east: number, height = 3): SceneEntityJson =>
  box(`Wall ${west}`, [(west + east) / 2, height / 2, 0], { size: [east - west, height, 8] })
export const WALL = wall(1, 2)

export const entityOf = (fixture: PhysicsFixture): Entity => defined(fixture.game.find('Walker'))
export const bodyOf = (fixture: PhysicsFixture): RigidBody => defined(entityOf(fixture).get(RigidBody))

/** The walker's position after each of the next `steps` steps. */
export function trace(fixture: PhysicsFixture, steps: number): Point[] {
  return Array.from({ length: steps }, () => {
    fixture.step(1)
    const { x, y, z } = entityOf(fixture).position
    return [x, y, z]
  })
}

/**
 * Where the walker is after 5 steps, having checked it stays there for 120
 * more: exactly on x and z, and within the 0.0001 its height always varied by
 * on the ground, which its snap measures again on every step (ADR 0057).
 */
export function settled(fixture: PhysicsFixture): Point {
  const [x, y, z] = defined(trace(fixture, 5)[4])
  for (const position of trace(fixture, 120)) expect(position).toEqual([x, expect.closeTo(y, 3), z])
  return [x, y, z]
}

/** Checks that the walker stays exactly where it started, on every axis. */
export function expectHeld(fixture: PhysicsFixture, start: Point): void {
  for (const position of trace(fixture, 60)) expect(position).toEqual(start.map(Math.fround))
}

/** Checks a centre is a radius of 0.4 west of (or behind) a wall's `face`, no farther from it than `NEAR`. */
export function expectOutOf(face: number, centre: number): void {
  expect(centre + 0.4).toBeLessThanOrEqual(face)
  expect(centre + 0.4).toBeGreaterThan(face - NEAR)
}
