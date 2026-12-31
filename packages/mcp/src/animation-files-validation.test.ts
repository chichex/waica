import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ProjectValidationReport } from './validation.js'

// Issue #441: the glbs an Animator's `animationFiles` lists, checked against
// its Model's skeleton, and their clips accepted wherever a clip is named.

const here = path.dirname(fileURLToPath(import.meta.url))
// The engine's rig: bones root, leg.L and leg.R; clips idle, walk and jump.
const RIG = path.resolve(here, '../../engine/fixtures/rig.glb')

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

/** What each clip of an animation file moves: glTF paths by node name. */
type Clips = Record<string, Record<string, 'translation' | 'rotation'>>

/** An animation file with no mesh and no skin: a glTF document of `clips` over the nodes they name. */
function animationFile(clips: Clips): string {
  const nodes = [...new Set(Object.values(clips).flatMap((tracks) => Object.keys(tracks)))]
  return JSON.stringify({
    asset: { version: '2.0' },
    scenes: [{ nodes: nodes.map((_, index) => index) }],
    nodes: nodes.map((name) => ({ name })),
    animations: Object.entries(clips).map(([name, tracks]) => ({
      name,
      channels: Object.entries(tracks).map(([node, target]) => ({ sampler: 0, target: { node: nodes.indexOf(node), path: target } })),
      samplers: [{ input: 0, output: 1 }],
    })),
  })
}

const MOVES = 'src/art/moves.gltf'
const MORE = 'src/art/more.gltf'
const PREFAB = 'src/characters/hero.character.json'
const SCENE = 'src/scenes/main.scene.json'
const FIELD = 'characters/hero:Animator.animationFiles'

/** A character on the rig with an Animator of the given props and, optionally, a machine of the given states. */
function heroOf(animator: Record<string, unknown>, states?: Record<string, unknown>): string {
  const machine = states ? [{ type: 'StateMachine', props: { initial: Object.keys(states)[0], states } }] : []
  const components = [{ type: 'Model', props: { src: 'src/art/rig.glb' } }, { type: 'Animator', props: animator }, ...machine]
  return JSON.stringify({ waicaPrefab: 1, type: 'character', components })
}

/** A 3D scene of instances of the hero, each with the given overrides. */
function sceneOf(instances: Record<string, Record<string, unknown>>): string {
  const entities = Object.entries(instances).map(([name, overrides]) => ({ name, prefab: 'characters/hero', overrides }))
  return JSON.stringify({ waicaScene: 3, render: { space: '3d' }, camera: { kind: 'perspective' }, entities })
}

/** A project with the rig under src/art and the given files, validated. */
async function rigProject(files: Record<string, string>): Promise<ProjectValidationReport> {
  const project = await makeProject({ 'src/art/rig.glb': new Uint8Array(await readFile(RIG)), ...files })
  roots.push(project)
  return validateProject(project)
}

const FILE_CODES = ['animation-clip-shadowed', 'animation-file-missing-bones', 'animation-file-skeleton-mismatch']
const NAME_CODES = ['missing-clip', 'missing-model']
/** The findings of the given codes, without their messages. */
const found = (result: ProjectValidationReport, codes: readonly string[]) =>
  result.findings.filter(({ code }) => codes.includes(code)).map(({ severity, code, file, ref }) => ({ severity, code, file, ref }))
const messages = (result: ProjectValidationReport, code: string) => result.findings.filter((finding) => finding.code === code).map(({ message }) => message)

/** A message holding `text`, typed as data (expect's matchers are `any`). */
const holding = (text: string): unknown => expect.stringContaining(text)

describe('validate_project checks each animation file against the Model (issue #441)', () => {
  it('warns once per file about the clips an earlier file already names, the Model’s own first', async () => {
    const result = await rigProject({
      [MOVES]: animationFile({ walk: { root: 'rotation' }, idle: { root: 'translation' }, wave: { 'leg.L': 'rotation' }, pivot: { root: 'rotation' } }),
      [MORE]: animationFile({ wave: { root: 'rotation' }, kick: { 'leg.R': 'rotation' } }),
      [PREFAB]: heroOf({ animationFiles: [MOVES, MORE], clips: { walk: { rootTurn: true }, wave: { rootTurn: true }, pivot: { rootTurn: true } } }),
    })

    const shadowed = { severity: 'warning', code: 'animation-clip-shadowed', file: PREFAB, ref: FIELD }
    expect(found(result, FILE_CODES)).toEqual([shadowed, shadowed])
    expect(messages(result, 'animation-clip-shadowed')).toEqual([
      `Animator on "characters/hero": animation file "${MOVES}" has clips that never play, because a file before it has the name: "walk" (from "src/art/rig.glb"), "idle" (from "src/art/rig.glb").`,
      `Animator on "characters/hero": animation file "${MORE}" has clips that never play, because a file before it has the name: "wave" (from "${MOVES}").`,
    ])
    expect(found(result, ['root-turn-without-root-track']).map(({ ref }) => ref)).toEqual(['characters/hero:Animator.clips.walk.rootTurn', 'characters/hero:Animator.clips.wave.rootTurn'])
  })

  it('warns once per file about the bones the Model lacks, naming them and the clips that move them', async () => {
    const result = await rigProject({
      [MOVES]: animationFile({
        wag: { 'leg.L': 'rotation', tail: 'rotation' },
        flap: { 'leg.R': 'rotation', 'wing.L': 'rotation', tail: 'translation' },
        wave: { 'leg.L': 'rotation' },
      }),
      [PREFAB]: heroOf({ animationFiles: [MOVES], initialClip: 'wag' }),
    })

    expect(found(result, [...FILE_CODES, ...NAME_CODES])).toEqual([{ severity: 'warning', code: 'animation-file-missing-bones', file: PREFAB, ref: FIELD }])
    expect(messages(result, 'animation-file-missing-bones')).toEqual([
      `Animator on "characters/hero": animation file "${MOVES}" moves bones with no counterpart in "src/art/rig.glb": tail, wingL. These clips play only on the rest: "wag", "flap".`,
    ])
  })
})

describe('validate_project and an animation file that adds no clip (issue #441)', () => {
  it('reports a file that shares no bone with the Model as an error, and none of its clips as playable', async () => {
    const result = await rigProject({
      [MOVES]: animationFile({ flap: { 'wing.L': 'rotation' }, walk: { 'wing.R': 'rotation' } }),
      [PREFAB]: heroOf({ animationFiles: [MOVES], initialClip: 'flap' }),
    })

    expect(found(result, [...FILE_CODES, ...NAME_CODES])).toEqual([
      { severity: 'error', code: 'animation-file-skeleton-mismatch', file: PREFAB, ref: FIELD },
      { severity: 'error', code: 'missing-clip', file: PREFAB, ref: 'Animator.initialClip' },
    ])
    expect(messages(result, 'animation-file-skeleton-mismatch')).toEqual([
      `Animator on "characters/hero": animation file "${MOVES}" has no clip that moves a node of "src/art/rig.glb", so none of its clips plays. Use a file whose bones have the Model's names, or say which bone is which in a map of boneMaps in src/game.json and name it in the entry: { "file": "${MOVES}", "boneMap": <name> }.`,
    ])
  })

  it('reports a file the project does not have, and no clip name as missing while its clips are unknown', async () => {
    const result = await rigProject({
      [MOVES]: animationFile({ wave: { 'leg.L': 'rotation' } }),
      [PREFAB]: heroOf({ animationFiles: [MOVES, 'src/art/gone.glb'], initialClip: 'perhaps', clips: { maybe: { rootMotion: true } } }, { greet: { clip: 'perhaps' } }),
    })

    expect(found(result, [...FILE_CODES, ...NAME_CODES])).toEqual([{ severity: 'error', code: 'missing-model', file: PREFAB, ref: 'Animator.animationFiles' }])
    expect(messages(result, 'missing-model')).toEqual([holding('references missing model "src/art/gone.glb"')])
  })

  it('reports no clip name as missing beside a file the project has but cannot be parsed', async () => {
    const animator = { animationFiles: [MOVES, 'src/art/broken.glb'], initialClip: 'perhaps', clips: { maybe: {} }, blends: { Mix: { param: 'speed', points: [{ clip: 'perhaps', at: 0 }] } } }
    const result = await rigProject({
      [MOVES]: animationFile({ wave: { 'leg.L': 'rotation' } }),
      'src/art/broken.glb': 'not a glb',
      [PREFAB]: heroOf(animator, { greet: { clip: 'perhaps' } }),
    })

    expect(found(result, [...FILE_CODES, ...NAME_CODES])).toEqual([])
  })
})

describe('the clips of animation files wherever a clip is named (issue #441)', () => {
  const files = {
    [MOVES]: animationFile({ wave: { 'leg.L': 'rotation' }, dash: { root: 'translation' } }),
    [MORE]: animationFile({ kick: { 'leg.R': 'rotation' } }),
  }

  it('accepts them in initialClip, the overrides, the blends and the states, and still reports a name no file has', async () => {
    const animator = {
      animationFiles: [MOVES, MORE],
      initialClip: 'wave',
      clips: { kick: { speed: 2 }, nope: { speed: 2 } },
      blends: { Mix: { param: 'speed', points: [{ clip: 'wave', at: 0 }, { clip: 'kick', at: 1 }] } },
    }
    const result = await rigProject({ ...files, [PREFAB]: heroOf(animator, { greet: { clip: 'wave' }, mix: { clip: 'Mix' }, lost: { clip: 'gone' } }) })

    expect(found(result, [...FILE_CODES, ...NAME_CODES]).map(({ code, ref }) => [code, ref])).toEqual([
      ['missing-clip', 'Animator.clips.nope'],
      ['missing-clip', 'StateMachine.states.lost.clip'],
    ])
  })

  it('judges their root motion by the Model’s root bone, though their file has no skin', async () => {
    const result = await rigProject({ ...files, [PREFAB]: heroOf({ animationFiles: [MOVES], clips: { dash: { rootMotion: true }, wave: { rootMotion: true } } }) })

    expect(result.findings.filter(({ code }) => code.startsWith('root-motion')).map(({ code, ref }) => [code, ref])).toEqual([
      ['root-motion-without-root-track', 'characters/hero:Animator.clips.wave.rootMotion'],
    ])
  })
})

/** A file made for a skeleton that calls the rig's root `Base` and its left leg `Bone_L`. */
const FOREIGN = animationFile({ wave: { Base: 'rotation', Bone_L: 'rotation' } })
const PAIRS = { Base: 'root', Bone_L: 'leg.L' }
const MAP_CODES = ['bone-map-unknown-bone', 'bone-map-duplicate-bone', 'missing-bone-map', 'invalid-animation-file', ...FILE_CODES, ...NAME_CODES]

/** src/game.json with the given bone maps. */
const gameOf = (boneMaps: unknown): string => JSON.stringify({ waicaGame: 1, archetype: 'platformer', boneMaps })

/** The rig playing `file` (FOREIGN by default) through the bone map `library`, validated. */
const mapped = (library: unknown, file = FOREIGN): Promise<ProjectValidationReport> =>
  rigProject({ [MOVES]: file, [PREFAB]: heroOf({ animationFiles: [{ file: MOVES, boneMap: 'library' }], initialClip: 'wave' }), 'src/game.json': gameOf({ library }) })

describe('validate_project and a bone map that names the wrong bones (issue #449)', () => {
  it.each([
    ['a pair in neither file', { hips: 'root', bones: { ...PAIRS, Nowhere: 'gone' } }, 'has pairs whose bones are in neither file: "Nowhere": "gone"'],
    ['a pair that is not text', { hips: 'root', bones: { ...PAIRS, Bone_L: 3 } }, 'has pairs whose bones are in neither file: "Bone_L": ""'],
    ['no hips', { bones: PAIRS }, 'names no "hips"'],
    ['hips the Model lacks', { hips: 'pelvis', bones: PAIRS }, 'names the hips "pelvis", which is not a bone of "src/art/rig.glb"'],
    ['every pair the other way round', { hips: 'root', bones: { root: 'Base', 'leg.L': 'Bone_L' } }, 'is written the other way round'],
  ])('reports %s as an error', async (_case, library, message) => {
    const result = await mapped(library)

    expect(found(result, ['bone-map-unknown-bone'])).toEqual([{ severity: 'error', code: 'bone-map-unknown-bone', file: PREFAB, ref: FIELD }])
    expect(messages(result, 'bone-map-unknown-bone')).toEqual([holding(`Animator on "characters/hero": bone map "library" of animation file "${MOVES}" ${message}`)])
  })

  it('reports a map the other way round though the two skeletons share a name', async () => {
    const result = await mapped({ hips: 'root', bones: { root: 'root', 'leg.L': 'Bone_L' } }, animationFile({ wave: { root: 'rotation', Bone_L: 'rotation' } }))

    expect(messages(result, 'bone-map-unknown-bone')).toEqual([holding('in neither file: "legL": "Bone_L"')])
  })

  it('reports two bones made the same one as an error, and the one the runtime then leaves out', async () => {
    const result = await mapped({ hips: 'root', bones: { ...PAIRS, Bone_R: 'leg.L' } }, animationFile({ wave: { Base: 'rotation', Bone_L: 'rotation', Bone_R: 'rotation' } }))

    expect(found(result, MAP_CODES)).toEqual([
      { severity: 'error', code: 'bone-map-duplicate-bone', file: PREFAB, ref: FIELD },
      { severity: 'warning', code: 'animation-file-missing-bones', file: PREFAB, ref: FIELD },
    ])
    expect(messages(result, 'bone-map-duplicate-bone')).toEqual([holding('"Bone_L" and "Bone_R" are both "legL"')])
  })
})

describe('validate_project and a bone map shared by files that differ (issue #449)', () => {
  it('only warns about a pair one of the two files lacks', async () => {
    const result = await mapped({ hips: 'root', bones: { ...PAIRS, Bone_R: 'leg.R', Tail: 'tail' } }, animationFile({ wave: { Base: 'rotation', Bone_L: 'rotation' }, wag: { Tail: 'rotation', Base: 'rotation' } }))

    expect(found(result, ['bone-map-unknown-bone'])).toEqual([{ severity: 'warning', code: 'bone-map-unknown-bone', file: PREFAB, ref: FIELD }])
    expect(messages(result, 'bone-map-unknown-bone')).toEqual([holding(`"Bone_R" is not in "${MOVES}", "tail" is not a bone of "src/art/rig.glb"`)])
    expect(messages(result, 'animation-file-missing-bones')).toEqual([holding('with no counterpart in "src/art/rig.glb": Tail. These clips play only on the rest: "wag".')])
  })

  it('warns about a bone named like one of the Model’s that the map gives another, which plays on none', async () => {
    const result = await mapped({ hips: 'root', bones: PAIRS }, animationFile({ wave: { Base: 'rotation', Bone_L: 'rotation', 'leg.L': 'rotation' } }))

    expect(found(result, MAP_CODES)).toEqual([{ severity: 'warning', code: 'animation-file-missing-bones', file: PREFAB, ref: FIELD }])
    expect(messages(result, 'animation-file-missing-bones')).toEqual([holding(': legL. These')])
  })

  it('has nothing to say about a map that pairs every bone that differs', async () => {
    expect(found(await mapped({ hips: 'root', bones: PAIRS }), MAP_CODES)).toEqual([])
    // The same names, and maybe another rest: a map with nothing to pair.
    expect(found(await mapped({ hips: 'root', bones: {} }, animationFile({ wave: { root: 'rotation', 'leg.L': 'rotation' } })), MAP_CODES)).toEqual([])
  })
})

describe('validate_project and the entries of animationFiles (issue #449)', () => {
  it.each([
    ['that boneMaps does not have', { other: { hips: 'root', bones: {} } }],
    ['that is null', { library: null }],
    ['that is a list', { library: [] }],
    ['with no boneMaps at all', undefined],
  ])('reports a bone map %s as an error', async (_case, boneMaps) => {
    const animator = { animationFiles: [{ file: MOVES, boneMap: 'library' }] }
    const result = await rigProject({ [MOVES]: animationFile({ wave: { 'leg.L': 'rotation' } }), [PREFAB]: heroOf(animator), 'src/game.json': gameOf(boneMaps) })

    expect(found(result, MAP_CODES)).toEqual([{ severity: 'error', code: 'missing-bone-map', file: PREFAB, ref: FIELD }])
    expect(messages(result, 'missing-bone-map')).toEqual([holding('names the bone map "library"')])
  })

  it('reports each entry that names no file, or a map by something else than its name, as an error', async () => {
    const animationFiles = [7, { boneMap: 'library' }, { file: MOVES, boneMap: { hips: 'root', bones: {} } }]
    const result = await rigProject({ [MOVES]: animationFile({ wave: { 'leg.L': 'rotation' } }), [PREFAB]: heroOf({ animationFiles }), 'src/game.json': gameOf({ library: { hips: 'root', bones: {} } }) })

    expect(found(result, MAP_CODES).map(({ severity, code }) => [severity, code])).toEqual([1, 2, 3].map(() => ['error', 'invalid-animation-file']))
    expect(messages(result, 'invalid-animation-file')).toEqual([holding('the entry 7'), holding('it names no file'), holding('its boneMap is not the name of one')])
  })

  it('reports a file beside a bone map that the project does not have', async () => {
    const result = await rigProject({ [PREFAB]: heroOf({ animationFiles: [{ file: 'src/art/gone.glb', boneMap: 'library' }] }), 'src/game.json': gameOf({ library: { hips: 'root', bones: PAIRS } }) })

    expect(found(result, MAP_CODES)).toEqual([{ severity: 'error', code: 'missing-model', file: PREFAB, ref: 'Animator.animationFiles' }])
    expect(messages(result, 'missing-model')).toEqual([holding('references missing model "src/art/gone.glb"')])
  })
})

/** A Model whose hips hang from another root bone, with a skin and a mesh node that is no bone. */
const ROOTED = JSON.stringify({
  asset: { version: '2.0' },
  scenes: [{ nodes: [0, 2] }],
  nodes: [{ name: 'root', children: [1] }, { name: 'hips' }, { name: 'Body', mesh: 0, skin: 0 }],
  meshes: [{ primitives: [] }],
  skins: [{ joints: [0, 1] }],
})

/** That Model playing `walk` of `file` with root motion, through the bone map `library`: what is found of the map, the file and the root motion. */
async function rooted(library: unknown, file: string, rootBone?: string) {
  const components = [
    { type: 'Model', props: { src: 'src/art/rooted.gltf' } },
    { type: 'Animator', props: { rootBone, animationFiles: [{ file: MOVES, boneMap: 'library' }], clips: { walk: { rootMotion: true } } } },
  ]
  const prefab = JSON.stringify({ waicaPrefab: 1, type: 'character', components })
  const result = await rigProject({ 'src/art/rooted.gltf': ROOTED, [MOVES]: file, [PREFAB]: prefab, 'src/game.json': gameOf({ library }) })
  return result.findings.filter(({ code }) => code.startsWith('root-motion') || MAP_CODES.includes(code))
}

describe('validate_project and the root motion of a converted clip (issue #449)', () => {
  it('counts the travel of the hips as the root bone’s, where the runtime puts it', async () => {
    expect(await rooted({ hips: 'hips', bones: { Hips: 'hips' } }, animationFile({ walk: { Hips: 'translation' } }))).toEqual([])
  })

  it('accepts the mapped hips as the named bone, but warns when conversion writes to another joint', async () => {
    const file = animationFile({ walk: { Hips: 'translation' } })
    expect(await rooted({ hips: 'hips', bones: { Hips: 'hips' } }, file, 'hips')).toEqual([])
    const other = await rooted({ hips: 'root', bones: { Hips: 'root' } }, file, 'hips')
    expect(other.map(({ code }) => code)).toEqual(['root-motion-without-root-track'])
  })

  it('counts the travel of a bone the file’s hips hang from, though it has no pair', async () => {
    const file = JSON.stringify({
      asset: { version: '2.0' },
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'Base', children: [1] }, { name: 'Hips' }],
      animations: [{ name: 'walk', channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }], samplers: [{ input: 0, output: 1 }] }],
    })

    expect(await rooted({ hips: 'hips', bones: { Hips: 'hips' } }, file)).toEqual([])
  })

  it('warns when the hips have no pair in the file, since the runtime then moves nothing in space', async () => {
    const findings = await rooted({ hips: 'hips', bones: {} }, animationFile({ walk: { root: 'rotation', Hips: 'translation' } }))

    expect(findings.map(({ severity, code }) => [severity, code])).toEqual([['warning', 'animation-file-missing-bones'], ['warning', 'root-motion-without-root-track']])
  })
})

describe('validate_project and a bone map that names a node of the Model that is no bone (issue #449)', () => {
  it('reports it as the hips and as a pair, which the runtime does not use', async () => {
    const findings = await rooted({ hips: 'Body', bones: { Hips: 'hips', Extra: 'Body' } }, animationFile({ walk: { Hips: 'rotation', Extra: 'rotation' } }))

    expect(findings.filter(({ code }) => code === 'bone-map-unknown-bone').map(({ severity, message }) => [severity, message])).toEqual([
      ['error', holding('names the hips "Body", which is not a bone of "src/art/rooted.gltf"')],
      ['warning', holding('"Body" is not a bone of "src/art/rooted.gltf"')],
    ])
  })
})

describe('validate_project and a bone map on a Model of rigid pieces (issue #449)', () => {
  it('counts only the turns of a clip, as the runtime does', async () => {
    const pieces = JSON.stringify({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ name: 'Door', mesh: 0 }], meshes: [{ primitives: [] }] })
    const components = [
      { type: 'Model', props: { src: 'src/art/pieces.gltf' } },
      { type: 'Animator', props: { animationFiles: [{ file: MOVES, boneMap: 'library' }, { file: MORE, boneMap: 'library' }] } },
    ]
    const result = await rigProject({
      'src/art/pieces.gltf': pieces,
      [MOVES]: animationFile({ slide: { Hinge: 'translation' } }),
      [MORE]: animationFile({ swing: { Hinge: 'rotation' } }),
      [PREFAB]: JSON.stringify({ waicaPrefab: 1, type: 'character', components }),
      'src/game.json': gameOf({ library: { hips: 'Door', bones: { Hinge: 'Door' } } }),
    })

    expect(messages(result, 'animation-file-skeleton-mismatch')).toEqual([holding(`"${MOVES}"`)])
  })
})

describe('animation files on a scene instance (issue #441)', () => {
  // wave and walk (shadowed) in one file; another with a clip of a bone the rig lacks.
  const files = {
    [MOVES]: animationFile({ wave: { 'leg.L': 'rotation' }, walk: { 'leg.L': 'rotation' }, dash: { root: 'translation' } }),
    [MORE]: animationFile({ wave: { 'leg.R': 'rotation', tail: 'rotation' }, dash: { 'leg.R': 'rotation' } }),
    [PREFAB]: heroOf({ animationFiles: [MOVES], clips: { dash: { rootMotion: true } } }, { greet: { clip: 'wave' } }),
  }
  const inScene = async (instances: Record<string, Record<string, unknown>>) => {
    const result = await rigProject({ ...files, [SCENE]: sceneOf(instances) })
    return result.findings.filter(({ file, severity }) => file === SCENE && severity !== 'info').map(({ code, ref }) => [code, ref])
  }

  it('keeps the prefab’s findings single unless the instance changes the files', async () => {
    const result = await rigProject({ ...files, [SCENE]: sceneOf({ Plain: {}, Renamed: { Animator: { initialClip: 'wave' } }, Tinted: { Model: { color: 255 } } }) })

    expect(found(result, FILE_CODES)).toEqual([{ severity: 'warning', code: 'animation-clip-shadowed', file: PREFAB, ref: FIELD }])
  })

  it('checks the files again for a changed animationFiles or Model.src', async () => {
    expect(await inScene({ Swapped: { Animator: { animationFiles: [MORE] } }, Reskinned: { Model: { src: 'src/art/rig.glb' } } })).toEqual([
      ['animation-file-missing-bones', 'Swapped:Animator.animationFiles'],
      // Its dash is another clip now, one that never moves the root bone.
      ['root-motion-without-root-track', 'Swapped:Animator.clips.dash.rootMotion'],
      ['animation-clip-shadowed', 'Reskinned:Animator.animationFiles'],
    ])
  })

  it('reports the state whose clip came from a file the instance drops, and a file it adds that does not exist', async () => {
    expect(await inScene({ Dropped: { Animator: { animationFiles: [], clips: {} } } })).toEqual([['missing-clip', 'StateMachine.states.greet.clip']])
    expect(await inScene({ Lost: { Animator: { animationFiles: ['src/art/gone.glb'] } } })).toEqual([['missing-model', 'Animator.animationFiles']])
  })
})
