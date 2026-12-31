// @vitest-environment happy-dom
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { clipsGlb, TURNED, UPRIGHT, type TestTrack } from '../test-glb.js'
import { defined, match } from '../test-support.js'
import { additiveClip } from './additive-clip.js'

// Issue #465, ADR 0073: a clip as what it adds to the pose below it.

const near = (values: readonly number[]): unknown[] => values.map((value) => match.closeTo(value, 6))

/** A clip of one second that moves the node `hips` from one place and size to others. */
function moving(name: string, place: readonly number[], size: readonly number[]): THREE.AnimationClip {
  return new THREE.AnimationClip(name, 1, [new THREE.VectorKeyframeTrack('hips.position', [0, 1], place), new THREE.VectorKeyframeTrack('hips.scale', [0, 1], size)])
}

/** The numbers of every track of a clip. */
const numbersOf = (clip: THREE.AnimationClip): number[][] => clip.tracks.map((track) => [...track.times, ...track.values])

const HOP = moving('hop', [0, 1, 0, 0, 3, 4], [1, 1, 1, 1, 2, 1])
const CROUCH = moving('crouch', [0, 0.5, 0, 9, 9, 9], [1, 0.5, 1, 9, 9, 9])

describe('what a clip adds in place and size (issue #465)', () => {
  it.each([
    ['its own first frame', undefined, { moved: [0, 2, 4], grown: [0, 1, 0] }],
    ['the first frame of another clip', CROUCH, { moved: [0, 2.5, 4], grown: [0, 1.5, 0] }],
  ])('is its difference from %s, by its weight', (_case, reference, { moved, grown }) => {
    for (const weight of [0, 0.5, 1]) {
      const hips = new THREE.Object3D()
      hips.name = 'hips'
      const mixer = new THREE.AnimationMixer(hips)
      mixer.clipAction(moving('below', [5, 6, 7, 5, 6, 7], [2, 2, 2, 2, 2, 2])).play()
      const action = mixer.clipAction(additiveClip(HOP, reference)).play().setEffectiveWeight(weight)
      action.time = 1
      mixer.update(0)

      expect(hips.position.toArray()).toEqual(near([5, 6, 7].map((value, axis) => value + weight * defined(moved[axis]))))
      expect(hips.scale.toArray()).toEqual(near([2, 2, 2].map((value, axis) => value + weight * defined(grown[axis]))))
    }
  })

  it('leaves both clips as they were, and is worked out once for the characters that share them', () => {
    const before = [HOP, CROUCH].map(numbersOf)
    const first = additiveClip(HOP, CROUCH)
    const second = additiveClip(HOP, CROUCH)

    expect([HOP, CROUCH].map(numbersOf)).toEqual(before)
    expect(HOP.blendMode).toBe(THREE.NormalAnimationBlendMode)
    expect(second.tracks).toEqual(first.tracks)
    expect(second.tracks.every((track, index) => track === first.tracks[index])).toBe(true)
  })
})

/** The clip that three's loader gives for a glb with one track. */
async function loaded(track: Omit<TestTrack, 'node' | 'path'>): Promise<THREE.AnimationClip> {
  const { animations } = await new GLTFLoader().parseAsync(clipsGlb([{ name: 'turn', seconds: 1, tracks: [{ node: 'leg.L', path: 'rotation', ...track }] }]), '')
  return defined(animations[0])
}

/** The rotation that a clip's tracks give the leg at `time`, on their own. */
function rotationAt({ duration, tracks }: THREE.AnimationClip, time: number): THREE.Quaternion {
  const leg = new THREE.Object3D()
  leg.name = 'legL'
  const mixer = new THREE.AnimationMixer(leg)
  mixer.clipAction(new THREE.AnimationClip('alone', duration, tracks)).play().time = time
  mixer.update(0)
  return leg.quaternion
}

describe('what a clip adds in rotation (issue #465)', () => {
  const SIDEWAYS = [0, Math.SQRT1_2, 0, Math.SQRT1_2]
  const tangents = [[0.3, 0.8, -0.4, 0.2], [-0.5, 0.1, 0.9, -0.3]] as const
  const spline = { from: TURNED, to: SIDEWAYS, tangents }

  it.each([
    ['a spline, from its own first key', spline, undefined],
    ['a spline, from the first key of another', spline, { from: SIDEWAYS, to: UPRIGHT, tangents }],
    ['a spline, from a clip that is not one', spline, { from: SIDEWAYS, to: UPRIGHT }],
    ['a clip that is not a spline, from one', { from: TURNED, to: SIDEWAYS }, spline],
  ])('is the turn from the reference at every time, between keys too, for %s', async (_case, track, other) => {
    const clip = await loaded(track)
    const reference = other && (await loaded(other))
    const back = rotationAt(reference ?? clip, 0).clone().invert()
    const added = additiveClip(clip, reference)

    for (const time of [0, 0.2, 0.5, 0.8, 1]) {
      const turn = back.clone().multiply(rotationAt(clip, time))
      expect(rotationAt(added, time).toArray(), `at ${time}`).toEqual(near(turn.toArray()))
    }
  })

  it('is measured from its own first key on a node that the reference does not move', async () => {
    const clip = await loaded(spline)

    expect(numbersOf(additiveClip(clip, HOP))).toEqual(numbersOf(additiveClip(clip)))
  })
})
