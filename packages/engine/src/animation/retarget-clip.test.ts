import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import type { BoneMap } from '../assets/glb-document.js'
import { angleBetween, blenderArmature, LIBRARY, LIMBS, nodeOf, openArmed, placeOf, placeTrack, poseAt, sceneOf, TO_OPEN_ARMED, turnTrack, withRoot, type TestSkeleton } from '../test-skeleton.js'
import { defined, match } from '../test-support.js'
import { retargetClips, type RetargetedClips } from './retarget-clip.js'

// Issue #449: a clip made for another skeleton, converted by a bone map.

/** The largest angle between a limb of the Model and the library's, in radians: about half a degree. */
const TOLERANCE = 0.01
const QUARTER = Math.PI / 2

/** The library's moves, for a scene of its skeleton: both arms, the forearm over its arm, the spine and a leg. */
function movesOf(library: THREE.Object3D): THREE.AnimationClip {
  return new THREE.AnimationClip('moves', 1, [
    turnTrack(library, 'spine.01', [[0, [0, 0, 0]], [1, [0.4, 0.3, 0]]]),
    turnTrack(library, 'upperarm.l', [[0, [0, 0, 0]], [0.5, [0, 0, QUARTER]], [1, [-1, 0, 0.3]]]),
    turnTrack(library, 'lowerarm.l', [[0, [0, 0, 0]], [1, [-QUARTER, 0, 0]]]),
    turnTrack(library, 'upperarm.r', [[0, [0, 0, 0]], [1, [-QUARTER, 0, 0]]]),
    turnTrack(library, 'thigh.l', [[0, [0, 0, 0]], [1, [-1, 0, 0]]]),
    turnTrack(library, 'calf.l', [[0, [0, 0, 0]], [1, [1.5, 0, 0]]]),
  ])
}

/** A crouch: the hips halve their height while the foot stays where it stands. */
function crouchOf(library: THREE.Object3D): THREE.AnimationClip {
  return new THREE.AnimationClip('crouch', 1, [
    placeTrack(library, 'pelvis', [[0, [0, 1, 0]], [0.5, [0, 0.5, 0]], [1, [0, 1, 0]]]),
    turnTrack(library, 'thigh.l', [[0, [0, 0, 0]], [0.5, [-Math.PI / 3, 0, 0]], [1, [0, 0, 0]]]),
    turnTrack(library, 'calf.l', [[0, [0, 0, 0]], [0.5, [(2 * Math.PI) / 3, 0, 0]], [1, [0, 0, 0]]]),
  ])
}

/** `clips` of the scene of a library, for the scene of a Model. */
const convert = ([library, model]: readonly [THREE.Object3D, THREE.Object3D], clips: THREE.AnimationClip[], boneMap: object = TO_OPEN_ARMED): RetargetedClips =>
  retargetClips({ model, file: library, clips, boneMap: { ...boneMap } })

/** The one clip of a conversion with nothing to say against its map. */
function only({ clips, issues }: RetargetedClips): THREE.AnimationClip {
  expect(issues).toEqual([])
  expect(clips).toHaveLength(1)
  return defined(clips[0])
}

/** Every limb of the Model pointing where the library's does, at each of `times`. */
function expectLimbsAlike(model: THREE.Object3D, clip: THREE.AnimationClip, { library, source, times }: { library: THREE.Object3D; source: THREE.AnimationClip; times: readonly number[] }): void {
  for (const time of times) {
    poseAt(library, source, time)
    poseAt(model, clip, time)
    for (const [from, to, start, end] of LIMBS) {
      expect(angleBetween([library, from, to], [model, start, end]), `${start} at ${time}`).toBeLessThan(TOLERANCE)
    }
  }
}

const trackNames = (clip: THREE.AnimationClip): string[] => clip.tracks.map((track) => track.name)

describe('a clip of a skeleton with other names, another rest and another size (issue #449)', () => {
  it.each([
    ['taller, under a turned and scaled armature', () => sceneOf(openArmed(1.5), { armature: blenderArmature() })],
    ['shorter', () => sceneOf(openArmed(0.6))],
  ])('points every mapped limb where the clip does, on a character that is %s', (_case, build) => {
    const library = sceneOf(LIBRARY, { armature: blenderArmature() })
    const source = movesOf(library)
    const model = build()
    const clip = only(convert([library, model], [source]))

    expect(clip.name).toBe('moves')
    expect(clip.duration).toBe(1)
    expectLimbsAlike(model, clip, { library, source, times: [0, 0.13, 0.37, 0.5, 0.81, 1] })
  })

  it.each([1.5, 0.6])('scales the hips’ height and keeps the feet by the ground, %s times as tall', (size) => {
    const library = sceneOf(LIBRARY)
    const model = sceneOf(openArmed(size), { armature: blenderArmature() })
    const clip = only(convert([library, model], [crouchOf(library)]))

    for (const [time, height] of [[0, 1], [0.25, 0.75], [0.5, 0.5], [1, 1]] as const) {
      poseAt(model, clip, time)
      expect(placeOf(model, 'Hips').y, `hips at ${time}`).toBeCloseTo(height * size, 4)
    }
    for (const time of [0, 0.5, 1]) {
      poseAt(model, clip, time)
      expect(Math.abs(placeOf(model, 'LeftFoot').y), `foot at ${time}`).toBeLessThan(0.01 * size)
    }
  })
})

describe('the files a conversion reads (issue #449)', () => {
  it('stay at rest', () => {
    const library = sceneOf(LIBRARY)
    const model = sceneOf(openArmed(1.5))
    const clips = [crouchOf(library), movesOf(library)]
    const poses = (): number[][] => [library, model].map((scene) => {
      const all: number[] = []
      scene.traverse((node) => all.push(...node.position.toArray(), ...node.quaternion.toArray()))
      return all
    })
    const before = poses()
    convert([library, model], clips)

    expect(poses()).toEqual(before)
  })
})

/** The library's names on the Model's rest: arms open. */
const OPEN_LIBRARY: TestSkeleton = Object.fromEntries(
  Object.entries(TO_OPEN_ARMED.bones).map(([name, model]) => {
    const { parent, ...bone } = defined(openArmed(1.2)[model])
    const above = Object.entries(TO_OPEN_ARMED.bones).find(([, each]) => each === parent)?.[0]
    return [name, { ...bone, ...(above ? { parent: above } : {}) }]
  }),
)

/** `skeleton`, by the library's names, with a twist bone half way along each limb, beside the bone the limb goes on to. */
function withTwists(skeleton: TestSkeleton): TestSkeleton {
  const twists = LIMBS.map(([from, to]) => {
    const [start, end] = [defined(skeleton[from]).at, defined(skeleton[to]).at]
    return [`${from}_twist`, { at: [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2], parent: from }] as const
  })
  return { ...skeleton, ...Object.fromEntries(twists) }
}

describe('the rest a conversion corrects (issue #449)', () => {
  it('is not that of a bone the limbs part from: a chest keeps its own, whatever way its arms leave it', () => {
    const library = sceneOf(LIBRARY)
    const model = sceneOf(openArmed(1.5))
    const rest = nodeOf(model, 'Chest').getWorldQuaternion(new THREE.Quaternion())
    poseAt(model, only(convert([library, model], [movesOf(library)])), 0)

    expect(nodeOf(model, 'Chest').getWorldQuaternion(new THREE.Quaternion()).angleTo(rest)).toBeLessThan(TOLERANCE)
  })
})

describe('what a bone map pairs (issue #449)', () => {
  it.each([
    ['', (skeleton: TestSkeleton) => skeleton],
    [', beside twist bones', withTwists],
  ])('corrects another rest of the same names with an empty list of bones%s', (_case, dressed) => {
    const library = sceneOf(dressed(LIBRARY))
    const model = sceneOf(dressed(OPEN_LIBRARY))
    const source = movesOf(library)
    const clip = only(convert([library, model], [source], { hips: 'pelvis', bones: {} }))

    for (const time of [0, 0.4, 1]) {
      poseAt(library, source, time)
      poseAt(model, clip, time)
      for (const [from, to] of LIMBS) expect(angleBetween([library, from, to], [model, from, to]), `${from} at ${time}`).toBeLessThan(TOLERANCE)
    }
  })

  it('takes the pair it names over one of the same name', () => {
    // Both have a "chest": the file's is the Model's Spine, and its spine.02 the Model's chest.
    const model = sceneOf({ Hips: { at: [0, 1, 0] }, Spine: { at: [0, 1.2, 0], parent: 'Hips' }, chest: { at: [0, 1.4, 0], parent: 'Spine' } })
    const library = sceneOf({ pelvis: { at: [0, 1, 0] }, chest: { at: [0, 1.2, 0], parent: 'pelvis' }, 'spine.02': { at: [0, 1.4, 0], parent: 'chest' } })
    const source = new THREE.AnimationClip('bow', 1, [turnTrack(library, 'chest', [[0, [1, 0, 0]], [1, [1, 0, 0]]])])
    const clip = only(convert([library, model], [source], { hips: 'Hips', bones: { pelvis: 'Hips', chest: 'Spine', 'spine.02': 'chest' } }))
    poseAt(library, source, 0)
    poseAt(model, clip, 0)

    expect(angleBetween([library, 'chest', 'spine.02'], [model, 'Spine', 'chest'])).toBeLessThan(TOLERANCE)
  })
})

describe('a bone of the clip with no pair (issue #449)', () => {
  it('is left out, and a file with no mesh converts', () => {
    const library = sceneOf({ ...LIBRARY, tail: { at: [0, 0.9, -0.2], parent: 'pelvis' } }, { skin: false })
    const clip = new THREE.AnimationClip('wag', 1, [turnTrack(library, 'tail', [[0, [0, 0, 0]], [1, [1, 0, 0]]]), ...movesOf(library).tracks])
    const model = sceneOf(openArmed(1.5))
    const converted = only(convert([library, model], [clip]))

    expect(trackNames(converted).filter((name) => name.startsWith('tail'))).toEqual([])
    expectLimbsAlike(model, converted, { library, source: clip, times: [0.6] })
  })

  it('gives no track to a clip that moves nothing else', () => {
    const library = sceneOf({ ...LIBRARY, tail: { at: [0, 0.9, -0.2], parent: 'pelvis' } })
    const wag = new THREE.AnimationClip('wag', 1, [turnTrack(library, 'tail', [[0, [0, 0, 0]], [1, [1, 0, 0]]])])

    expect(only(convert([library, sceneOf(openArmed(1))], [wag])).tracks).toEqual([])
  })
})

describe('the keys of a converted clip (issue #449)', () => {
  it('keeps a move between keys that are not evenly spaced', () => {
    const library = sceneOf(LIBRARY)
    const punch = new THREE.AnimationClip('punch', 1, [turnTrack(library, 'upperarm.l', [[0, [0, 0, 0]], [0.1, [-QUARTER, 0, 0]], [0.2, [0, 0, 0]], [1, [0, 0, 0]]])])
    const model = sceneOf(openArmed(1.5))
    const clip = only(convert([library, model], [punch]))

    expectLimbsAlike(model, clip, { library, source: punch, times: [0, 0.05, 0.1, 0.15, 0.2, 0.7, 1] })
    const times = [...defined(clip.tracks[0]).times]
    expect(times).toContain(Math.fround(0.1))
    expect(Math.max(...times.slice(1).map((time, index) => time - defined(times[index])))).toBeLessThan(1 / 29)
  })

  it('converts a pose of one key', () => {
    const library = sceneOf(LIBRARY)
    const pose = new THREE.AnimationClip('pose', 0, [turnTrack(library, 'upperarm.l', [[0, [0, 0, 1]]]), turnTrack(library, 'thigh.l', [[0, [-1, 0, 0]]])])
    const model = sceneOf(openArmed(1.5))
    const clip = only(convert([library, model], [pose]))

    expect(clip.tracks.map((track) => track.times.length)).toEqual(clip.tracks.map(() => 1))
    expectLimbsAlike(model, clip, { library, source: pose, times: [0] })
  })

  it('stay, with a bounded number of samples between them, however far apart its file puts them', () => {
    const [library, model] = [sceneOf({ pelvis: { at: [0, 1, 0] } }), sceneOf({ Hips: { at: [0, 1, 0] } })] as const
    const days = new THREE.AnimationClip('days', 1e6, [turnTrack(library, 'pelvis', [[0, [0, 0, 0]], [1, [1, 0, 0]], [1e6, [0, 0, 0]]])])
    const times = [...defined(only(convert([library, model], [days])).tracks[0]).times]

    expect(times.length).toBeLessThan(18_010)
    expect(times).toEqual(match.arrayContaining([0, 1, 1e6]))
  })
})

/** A library whose travel is on a root bone apart from the hips, which bob. */
function traveling(): { library: THREE.Group; clip: THREE.AnimationClip } {
  const library = sceneOf(withRoot(LIBRARY))
  const clip = new THREE.AnimationClip('walk', 1, [
    placeTrack(library, 'root', [[0, [0, 0, 0]], [1, [0.5, 0, 2]]]),
    placeTrack(library, 'pelvis', [[0, [0, 1, 0]], [0.5, [0, 0.9, 0]], [1, [0, 1, 0]]]),
  ])
  return { library, clip }
}

describe('the movement in space of a converted clip (issue #449)', () => {
  it('adds a separate root’s travel to the hips’, scaled, and moves no other bone', () => {
    const { library, clip } = traveling()
    const model = sceneOf(openArmed(1.5), { armature: blenderArmature() })
    const converted = only(convert([library, model], [clip]))
    poseAt(model, converted, 0.5)

    expect(placeOf(model, 'Hips').toArray()).toEqual([match.closeTo(0.375, 4), match.closeTo(1.35, 4), match.closeTo(1.5, 4)])
    expect(trackNames(converted).filter((name) => name.endsWith('.position'))).toEqual(['Hips.position'])
  })

  it('gives the travel over the ground to the Model’s root bone and leaves the hips over it', () => {
    const { library, clip } = traveling()
    const model = sceneOf(withRoot(openArmed(1.5), [QUARTER, 0, 0]))
    const converted = only(convert([library, model], [clip]))
    poseAt(model, converted, 0.5)

    expect(placeOf(model, 'root').toArray()).toEqual([match.closeTo(0.375, 4), match.closeTo(0, 4), match.closeTo(1.5, 4)])
    expect(placeOf(model, 'Hips').toArray()).toEqual([match.closeTo(0.375, 4), match.closeTo(1.35, 4), match.closeTo(1.5, 4)])
  })
})

describe('a bone map whose hips cannot be used (issue #449)', () => {
  it.each([
    ['is missing', { bones: TO_OPEN_ARMED.bones }, 'names the hips "", which is not a bone of the Model'],
    ['is not a bone of the Model', { ...TO_OPEN_ARMED, hips: 'Pelvis' }, 'names the hips "Pelvis", which is not a bone of the Model'],
    ['has no pair in the file', { hips: 'Hips', bones: { ...TO_OPEN_ARMED.bones, pelvis: 'Nowhere' } }, 'pairs no bone of the file with its hips "Hips"'],
  ])('turns the bones and moves none when it %s, and says so', (_case, boneMap, issue) => {
    const library = sceneOf(LIBRARY)
    const source = movesOf(library)
    const model = sceneOf(openArmed(1.5))
    const { clips, issues } = convert([library, model], [new THREE.AnimationClip('all', 1, [...source.tracks, ...crouchOf(library).tracks.slice(0, 1)])], boneMap)
    const clip = defined(clips[0])

    expect(issues).toEqual([match.stringContaining(issue)])
    expect(trackNames(clip).filter((name) => name.endsWith('.position'))).toEqual([])
    poseAt(library, source, 1)
    poseAt(model, clip, 1)
    expect(angleBetween([library, 'upperarm.l', 'lowerarm.l'], [model, 'LeftArm', 'LeftForeArm'])).toBeLessThan(TOLERANCE)
  })
})

describe('a bone map that cannot be used whole (issue #449)', () => {
  it('ignores a pair that is not text, and says so', () => {
    const library = sceneOf(LIBRARY)
    const { clips, issues } = convert([library, sceneOf(openArmed(1))], [movesOf(library)], { ...TO_OPEN_ARMED, bones: { ...TO_OPEN_ARMED.bones, 'upperarm.l': 3 } })

    expect(issues).toEqual([match.stringContaining('pairs "upperarml" with something that is not a bone')])
    expect(trackNames(defined(clips[0]))).not.toContain('LeftArm.quaternion')
    expect(trackNames(defined(clips[0]))).toContain('RightArm.quaternion')
  })
})

describe('a Model of rigid pieces, with no skeleton (issue #449)', () => {
  it('takes the turns of the clip as they are, and no piece moves in space', () => {
    const library = sceneOf(LIBRARY)
    const source = movesOf(library)
    source.tracks.push(placeTrack(library, 'pelvis', [[0, [0, 1, 0]], [1, [0, 0, 1]]]), placeTrack(library, 'upperarm.l', [[0, [0.2, 1.45, 0]]]))
    const map: BoneMap = { hips: 'Hips', bones: { pelvis: 'Hips', 'upperarm.l': 'LeftArm', 'thigh.l': 'LeftUpLeg' } }
    const clip = only(convert([library, sceneOf(openArmed(1.5), { skin: false })], [source], map))

    expect(trackNames(clip)).toEqual(['LeftArm.quaternion', 'LeftUpLeg.quaternion'])
    expect([...defined(clip.tracks[0]).values]).toEqual([...defined(source.tracks[1]).values])
  })
})
