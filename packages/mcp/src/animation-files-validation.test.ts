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
      [MOVES]: animationFile({ walk: { 'leg.L': 'rotation' }, idle: { root: 'translation' }, wave: { 'leg.L': 'rotation' } }),
      [MORE]: animationFile({ wave: { 'leg.R': 'rotation' }, kick: { 'leg.R': 'rotation' } }),
      [PREFAB]: heroOf({ animationFiles: [MOVES, MORE] }),
    })

    const shadowed = { severity: 'warning', code: 'animation-clip-shadowed', file: PREFAB, ref: FIELD }
    expect(found(result, FILE_CODES)).toEqual([shadowed, shadowed])
    expect(messages(result, 'animation-clip-shadowed')).toEqual([
      `Animator on "characters/hero": animation file "${MOVES}" has clips that never play, because a file before it has the name: "walk" (from "src/art/rig.glb"), "idle" (from "src/art/rig.glb").`,
      `Animator on "characters/hero": animation file "${MORE}" has clips that never play, because a file before it has the name: "wave" (from "${MOVES}").`,
    ])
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
      `Animator on "characters/hero": animation file "${MOVES}" moves bones that "src/art/rig.glb" does not have: tail, wingL. These clips play only on the bones it has: "wag", "flap".`,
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
      `Animator on "characters/hero": animation file "${MOVES}" has no clip that moves a node of "src/art/rig.glb", so none of its clips plays. Use a file whose bones have the Model's names.`,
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
