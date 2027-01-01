import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ProjectValidationReport } from './validation.js'

// Issue #564: an Animator clip's inPlace is checked as its rootMotion is.

const here = path.dirname(fileURLToPath(import.meta.url))
// The engine's rig: a skin whose top joint is "root"; its "idle" moves root, "walk" does not.
const RIG = path.resolve(here, '../../engine/fixtures/rig.glb')

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

/** A glTF document with no skin: one node its "Slide" clip moves. */
const SLIDER = JSON.stringify({
  asset: { version: '2.0' },
  scenes: [{ nodes: [0] }],
  nodes: [{ name: 'Crate' }],
  animations: [{ name: 'Slide', channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }], samplers: [{ input: 0, output: 1 }] }],
})

const SCENE = 'src/scenes/main.scene.json'
const PREFAB = 'src/characters/hero.character.json'
const RIDER = 'src/characters/rider.character.json'

/** A project with the rig and the slider under src/art, and the given files. */
async function riggedProject(files: Record<string, string>): Promise<ProjectValidationReport> {
  const project = await makeProject({ 'src/art/rig.glb': new Uint8Array(await readFile(RIG)), 'src/art/slider.gltf': SLIDER, ...files })
  roots.push(project)
  return validateProject(project)
}

const sceneOf = (entities: unknown[]) => JSON.stringify({ waicaScene: 3, render: { space: '3d' }, camera: { kind: 'perspective' }, entities })
const heroOf = (clips: Record<string, unknown>, src = 'src/art/rig.glb') =>
  JSON.stringify({ waicaPrefab: 1, type: 'character', components: [{ type: 'Model', props: { src } }, { type: 'Animator', props: { clips } }] })

const findingsOf = (result: ProjectValidationReport, prefix: string) =>
  result.findings.filter(({ code }) => code.includes(prefix)).map(({ severity, code, file, ref }) => ({ severity, code, file, ref }))
const inPlace = (result: ProjectValidationReport) => findingsOf(result, 'in-place')
const messageOf = (result: ProjectValidationReport, code: string) => result.findings.find((finding) => finding.code === code)?.message

describe('the value of inPlace in validate_project', () => {
  it('passes a clip that moves the root bone, a false and a missing inPlace', async () => {
    const result = await riggedProject({ [PREFAB]: heroOf({ idle: { inPlace: true }, walk: { inPlace: false }, jump: { loop: false } }) })
    expect(inPlace(result)).toEqual([])
  })

  it('reports an inPlace that is not true or false, as an error that needs no glb', async () => {
    const result = await riggedProject({ [PREFAB]: heroOf({ idle: { inPlace: 'yes' } }, 'src/art/unknown.glb') })
    expect(inPlace(result)).toEqual([{ severity: 'error', code: 'invalid-in-place', file: PREFAB, ref: 'characters/hero:Animator.clips.idle.inPlace' }])
    expect(messageOf(result, 'invalid-in-place')).toBe(
      'Animator on "characters/hero": clips.idle.inPlace must be true or false; got "yes", so the clip plays as it was made. Write true to play it in place, or remove it.',
    )
  })

  it('warns once that inPlace is ignored beside rootMotion, also when an entity override brings the second mark', async () => {
    const result = await riggedProject({
      [PREFAB]: heroOf({ walk: { rootMotion: true, inPlace: true } }),
      [RIDER]: heroOf({ idle: { inPlace: true } }),
      [SCENE]: sceneOf([{ name: 'Both', prefab: 'characters/rider', overrides: { Animator: { clips: { idle: { inPlace: true, rootMotion: true } } } } }]),
    })
    expect(inPlace(result)).toEqual([
      { severity: 'warning', code: 'in-place-ignored', file: PREFAB, ref: 'characters/hero:Animator.clips.walk.inPlace' },
      { severity: 'warning', code: 'in-place-ignored', file: SCENE, ref: 'Both:Animator.clips.idle.inPlace' },
    ])
    // rootMotion is judged as always.
    expect(findingsOf(result, 'root-motion').map(({ code, ref }) => [code, ref])).toEqual([['root-motion-without-root-track', 'characters/hero:Animator.clips.walk.rootMotion']])
  })
})

describe('an inPlace with nothing to hold in validate_project', () => {
  it('warns for a clip with no position track on the root bone and for a model without a skeleton', async () => {
    const result = await riggedProject({
      [PREFAB]: heroOf({ walk: { inPlace: true } }),
      [RIDER]: heroOf({ Slide: { inPlace: true } }, 'src/art/slider.gltf'),
    })
    expect(inPlace(result)).toEqual([
      { severity: 'warning', code: 'in-place-without-root-track', file: PREFAB, ref: 'characters/hero:Animator.clips.walk.inPlace' },
      { severity: 'warning', code: 'in-place-without-skeleton', file: RIDER, ref: 'characters/rider:Animator.clips.Slide.inPlace' },
    ])
    expect(messageOf(result, 'in-place-without-root-track')).toBe(
      'Animator on "characters/hero": clips.walk.inPlace is true, but clip "walk" never moves the root bone "root" (it has no position track on it), so it plays as it was made. Remove inPlace, or pick a clip that travels.',
    )
    expect(messageOf(result, 'in-place-without-skeleton')).toBe(
      'Animator on "characters/rider": clips.Slide.inPlace is true, but the Model\'s file has no skeleton, so clip "Slide" plays as it was made. Remove inPlace, or use a skinned model.',
    )
  })
})
