// Fixtures of the tests of the turns a game gives bones (issue #566). In most of
// their Games `Hero` has the turn and `Twin` is the same character without it.
import * as THREE from 'three/webgpu'
import { expect } from 'vitest'
import { Component } from '../component.js'
import type { Game } from '../game.js'
import { bodies, EVERY_BONE, poseOf } from '../test-layered-body.js'
import { bonesOf } from '../test-rig.js'
import { defined, match } from '../test-support.js'

export type Turn = [number, number, number]

export const TURN: Turn = [0, 0.6, 0.2]

export const turnOf = ([x, y, z]: Turn): THREE.Quaternion => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z))

/** What `toEqual` takes for a bone's local quaternion that is `turn` alone. */
export const about = (turn: Turn): unknown[] => turnOf(turn).toArray().map((value) => match.closeTo(value, 6))

export const pair = (props: Record<string, unknown>): Promise<Game> => bodies({ Hero: props, Twin: props })

export const boneOf = (game: Game, name: string, bone: string): THREE.Bone =>
  defined(bonesOf(defined(game.find(name))).find((each) => each.name === bone), bone)

/** How a bone is turned in the axes of its entity. */
function inCharacter(game: Game, name: string, bone: string): THREE.Quaternion {
  const character = defined(game.find(name)).node.getWorldQuaternion(new THREE.Quaternion())
  return character.invert().multiply(boneOf(game, name, bone).getWorldQuaternion(new THREE.Quaternion()))
}

/** Checks that the hero's bone is its twin's, turned by `turn` once around the axes of the character. */
export function expectTurned(game: Game, bone: string, turn: Turn): void {
  // three's mixing leaves quaternions a hair off unit length, which `angleTo` reads as an angle.
  const expected = turnOf(turn).multiply(inCharacter(game, 'Twin', bone)).normalize()
  expect(inCharacter(game, 'Hero', bone).normalize().angleTo(expected)).toBeLessThan(1e-5)
}

/** Checks that the hero is where its twin is, bit for bit. */
export function expectAsTwin(game: Game): void {
  expect(poseOf(game, 'Hero', EVERY_BONE)).toEqual(poseOf(game, 'Twin', EVERY_BONE))
}

/** The game's own code, after its Animator, as a component with `updateAfter: ['Animator']`. */
export class After extends Component {
  static override componentName = 'After'
  static override updateAfter: readonly string[] = ['Animator']
  work: (() => void) | undefined
  override onUpdate(): void {
    this.work?.()
  }
}

/** Runs `work` once, in the next step, after the Animators of the entity and of the ones before it. */
export function afterAnimator(game: Game, name: string, work: () => void): void {
  const entity = defined(game.find(name))
  const after = entity.get(After) ?? entity.add(After)
  after.work = () => {
    after.work = undefined
    work()
  }
}
