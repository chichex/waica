import type { Vector3 } from 'three/webgpu'
import { expect } from 'vitest'
import knight from '../../../archetype-third-person/assets/knight.glb?inline'
import { GltfModelBackend } from '../assets/model-backend.js'
import { Animator } from '../components/animator.js'
import { Collider } from '../components/collider.js'
import { Model } from '../components/model.js'
import { Ragdoll } from '../components/ragdoll.js'
import { RigidBody } from '../components/rigid-body.js'
import type { Game } from '../game.js'
import type { SceneEntityJson } from '../scene.js'
import { StateMachine } from '../state/state-machine.js'
import { FLOOR, physicsFixture, worldOf, type PhysicsFixtureOptions } from '../test-physics-3d.js'
import { rigEntity, rigGame, serveRig, step } from '../test-rig.js'
import { defined } from '../test-support.js'
import type { ArticulatedBody } from './ragdoll-physics.js'

const KNIGHT_FILE = '/assets/tp-knight'
export const KNIGHT_MODEL = { type: 'Model', props: { src: 'waica:tp-knight' } }
export const WALK_BODY = [
  { type: 'Collider', props: { shape: 'capsule', radius: 0.35, height: 2.3, offset: [0, 1.15, 0] } },
  { type: 'RigidBody', props: { type: 'kinematic', mass: 11 } },
]
export const CAPSULE = { radius: 0.15, height: 0.4 }
export const KNIGHT: SceneEntityJson = {
  name: 'Knight', position: [0, 3, 0], components: [KNIGHT_MODEL, { type: 'Animator', props: { initialClip: 'Idle' } }, ...WALK_BODY, { type: 'Ragdoll', props: { preset: 'waica:tp-knight' } }],
}
export const RAGDOLL_CLASSES = { Model, Animator, StateMachine, Ragdoll }

export function serveKnight(): void {
  const bytes = Uint8Array.from(atob(knight.slice(knight.indexOf(',') + 1)), (char) => char.charCodeAt(0))
  serveRig({ [KNIGHT_FILE]: bytes.buffer })
}

export function heroOf(game: Game, name = KNIGHT.name) {
  const hero = defined(game.find(name))
  const animator = defined(hero.get(Animator))
  const ragdoll = defined(hero.get(Ragdoll))
  return { hero, animator, ragdoll, walking: defined(hero.get(RigidBody)) }
}

export async function knightFixture(entities: SceneEntityJson[] = [FLOOR, KNIGHT], options: PhysicsFixtureOptions = {}) {
  serveKnight()
  const fixture = await physicsFixture(entities, { ...options, components: { ...RAGDOLL_CLASSES, ...options.components }, game: { models: new GltfModelBackend(), ...options.game } })
  return { ...fixture, ...heroOf(fixture.game) }
}

export function assemblyOf(game: Game, name = KNIGHT.name): ArticulatedBody {
  const entity = defined(game.find(name))
  return defined(worldOf(game).ragdollOf(entity), 'a mounted ragdoll')
}

export function pointOf(limb: ArticulatedBody['root']): Vector3 {
  return limb.pivot.clone().applyQuaternion(limb.record.body.rotation()).add(limb.record.body.translation())
}

export function expectTied(assembly: ArticulatedBody, tolerance = 0.03): void {
  expect(assembly.joints).toHaveLength(assembly.limbs.length - 1)
  for (const { parent, child, pivots } of assembly.ties) {
    const target = defined(assembly.limbs[parent]).record.body
    const anchor = pivots.anchor.clone().applyQuaternion(target.rotation()).add(target.translation())
    expect(anchor.distanceTo(pointOf(defined(assembly.limbs[child])))).toBeLessThan(tolerance)
  }
}

async function fadingRig(articulated: boolean) {
  const entry = rigEntity('Walker', { initialClip: 'walk', fade: 0.5 })
  const walking = { ...entry, components: [...defined(entry.components), ...WALK_BODY] }
  const game = await rigGame(articulated ? [FLOOR, walking] : [entry], { components: { Collider, RigidBody } })
  await game.assets.ready()
  const entity = defined(game.find('Walker'))
  const animator = defined(entity.get(Animator))
  animator.play('idle')
  step(game, 5)
  if (articulated) {
    const ragdoll = entity.add(Ragdoll, { bones: ['root', 'leg.L'].map((bone) => ({ bone, ...CAPSULE })) })
    expect(ragdoll.goLimp()).toBe(true)
    step(game, 23)
    expect(ragdoll.recover()).toBe(true)
  }
  return Array.from({ length: 20 }, () => {
    const state = animator.inspectState()
    step(game, 1)
    return state
  })
}

export async function pausedFadeTraces() {
  return [await fadingRig(true), await fadingRig(false)]
}

export function expectCounts(game: Game, bodies: number, joints: number): void {
  const { raw } = worldOf(game)
  expect(raw.bodies.len()).toBe(bodies)
  expect(raw.impulseJoints.len()).toBe(joints)
}
