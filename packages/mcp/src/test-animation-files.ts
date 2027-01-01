// Test support for the validation of an Animator's `animationFiles` (issues #441
// and #449), excluded from builds: projects with a character on the engine's
// rig, the animation files and bone maps it names, and what is found in them.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect } from 'vitest'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ProjectValidationReport } from './validation.js'

const here = path.dirname(fileURLToPath(import.meta.url))
// The engine's rig: bones root, leg.L and leg.R; clips idle, walk and jump.
const RIG = path.resolve(here, '../../engine/fixtures/rig.glb')

export const MOVES = 'src/art/moves.gltf'
export const MORE = 'src/art/more.gltf'
export const PREFAB = 'src/characters/hero.character.json'
export const SCENE = 'src/scenes/main.scene.json'
export const FIELD = 'characters/hero:Animator.animationFiles'

/** What each clip of an animation file moves: glTF paths by node name. */
type Clips = Record<string, Record<string, 'translation' | 'rotation'>>

/** An animation file with no mesh and no skin: a glTF document of `clips` over the nodes they name. */
export function animationFile(clips: Clips): string {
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

/** A character on the rig with an Animator of the given props and, optionally, a machine of the given states. */
export function heroOf(animator: Record<string, unknown>, states?: Record<string, unknown>): string {
  const machine = states ? [{ type: 'StateMachine', props: { initial: Object.keys(states)[0], states } }] : []
  const components = [{ type: 'Model', props: { src: 'src/art/rig.glb' } }, { type: 'Animator', props: animator }, ...machine]
  return JSON.stringify({ waicaPrefab: 1, type: 'character', components })
}

/** The projects made since the last test ended. */
const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

/** A project with the rig under src/art and the given files, validated. */
export async function rigProject(files: Record<string, string>): Promise<ProjectValidationReport> {
  const project = await makeProject({ 'src/art/rig.glb': new Uint8Array(await readFile(RIG)), ...files })
  roots.push(project)
  return validateProject(project)
}

/** src/game.json with the given bone maps. */
export const gameOf = (boneMaps: unknown): string => JSON.stringify({ waicaGame: 1, archetype: 'platformer', boneMaps })

/** A file of the one clip a library names every file with: the rig's root, moved or turned, and its left leg, by the rig's names or by a foreign skeleton's. */
export const libraryFile = (motion: 'translation' | 'rotation', foreign = false): string =>
  animationFile({ 'mixamo.com': foreign ? { Base: motion, Bone_L: 'rotation' } : { root: motion, 'leg.L': 'rotation' } })

/** Two such files, their clips named `trot`, which travels, and `gallop`, which turns; `foreign` ones through a bone map. */
export function namedProject(foreign: boolean, animator: Record<string, unknown>, states?: Record<string, unknown>): Promise<ProjectValidationReport> {
  const boneMap = foreign ? 'library' : undefined
  const animationFiles = [{ file: MOVES, boneMap, as: 'trot' }, { file: MORE, boneMap, as: 'gallop' }]
  return rigProject({
    [MOVES]: libraryFile('translation', foreign),
    [MORE]: libraryFile('rotation', foreign),
    [PREFAB]: heroOf({ animationFiles, ...animator }, states),
    'src/game.json': gameOf({ library: { hips: 'root', bones: { Base: 'root', Bone_L: 'leg.L' } } }),
  })
}

/** Everything found but what is only information. */
export const problems = (result: ProjectValidationReport) => result.findings.filter(({ severity }) => severity !== 'info')

/** The findings of the given codes, without their messages. */
export const found = (result: ProjectValidationReport, codes: readonly string[]) =>
  result.findings.filter(({ code }) => codes.includes(code)).map(({ severity, code, file, ref }) => ({ severity, code, file, ref }))
export const messages = (result: ProjectValidationReport, code: string) => result.findings.filter((finding) => finding.code === code).map(({ message }) => message)

/** A message holding `text`, typed as data (expect's matchers are `any`). */
export const holding = (text: string): unknown => expect.stringContaining(text)
