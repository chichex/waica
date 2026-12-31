import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { readModelDocument } from './glb-document.js'
import { gltfRootMotion } from './root-motion-validation.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ProjectValidationReport } from './validation.js'

// Issue #347: an Animator clip's rootMotion that is not a boolean, on a model
// without a skeleton, or on a clip that never moves the root bone reaches
// the author before Play, read from the glTF document alone.

const here = path.dirname(fileURLToPath(import.meta.url))
// The engine's rig: a skin whose top joint is "root"; its "idle" moves root, "walk" and "jump" do not.
const RIG = path.resolve(here, '../../engine/fixtures/rig.glb')
const KNIGHT = path.resolve(here, '../../archetype-third-person/assets/knight.glb')

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

/** A glTF document with no skin: one node its "Slide" clip moves. */
const SLIDER = JSON.stringify({
  asset: { version: '2.0' },
  scenes: [{ nodes: [0] }],
  nodes: [{ name: 'Crate' }],
  animations: [{ name: 'Slide', channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }], samplers: [{ input: 0, output: 1 }] }],
})

/** A glTF document with a skin whose "idle" only turns its root bone. */
const STILL_RIG = JSON.stringify({
  asset: { version: '2.0' },
  scenes: [{ nodes: [0, 1] }],
  nodes: [{ name: 'Body', mesh: 0, skin: 0 }, { name: 'root' }],
  skins: [{ joints: [1] }],
  animations: [{ name: 'idle', channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }], samplers: [{ input: 0, output: 1 }] }],
})

const translates = (node: number) => ({ sampler: 0, target: { node, path: 'translation' } })

describe('gltfRootMotion', () => {
  it('finds the top joint of the first skinned mesh, and the clips with a position track on it', () => {
    const document = {
      scenes: [{ nodes: [0, 1] }],
      nodes: [{ name: 'Body', mesh: 0, skin: 0 }, { name: 'root', children: [2] }, { name: 'hips' }],
      skins: [{ joints: [2, 1] }],
      animations: [
        { name: 'Dash', channels: [translates(1)] },
        { name: 'Wave', channels: [translates(2), { sampler: 0, target: { node: 1, path: 'rotation' } }] },
        { channels: [translates(1)] },
      ],
    }
    expect(gltfRootMotion(document)).toEqual({ rootBone: 'root', binding: 'root', rootTracks: new Set(['Dash', 'animation_2']), turnTracks: new Set(['Wave']) })
  })

  it('takes the first skinned mesh depth first in file order, from the default scene, and names the bone as three does', () => {
    const document = {
      scene: 1,
      scenes: [{ nodes: [4] }, { nodes: [0, 3] }],
      nodes: [{ children: [1] }, { mesh: 0, skin: 1 }, { name: 'mixamorig:Hips' }, { mesh: 1, skin: 0 }, { mesh: 2, skin: 0 }, { name: 'other' }],
      skins: [{ joints: [5] }, { joints: [2] }],
    }
    expect(gltfRootMotion(document)).toMatchObject({ rootBone: 'mixamorigHips', rootTracks: new Set() })
  })

  it('reads no skeleton without a skinned mesh in the scene, and nothing without a default scene', () => {
    expect(gltfRootMotion(JSON.parse(SLIDER) as Record<string, unknown>)).toMatchObject({ rootBone: null, rootTracks: new Set(), turnTracks: new Set() })
    const unshown = { scenes: [{ nodes: [0] }], nodes: [{ name: 'Crate' }, { mesh: 0, skin: 0 }], skins: [{ joints: [0] }] }
    expect(gltfRootMotion(unshown)).toMatchObject({ rootBone: null, rootTracks: new Set(), turnTracks: new Set() })
    expect(gltfRootMotion({ nodes: [{ mesh: 0, skin: 0 }], skins: [{ joints: [0] }] })).toBeNull()
  })

  it('reads the third-person Knight as the runtime does: its root bone is "root", which Dodge_Forward moves', async () => {
    const document = await readModelDocument(KNIGHT)
    const knight = document && gltfRootMotion(document)
    expect(knight?.rootBone).toBe('root')
    expect(knight?.rootTracks.has('Dodge_Forward')).toBe(true)
  })

  it('stops at a loop of children lists instead of climbing it for ever', () => {
    const document = { scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, skin: 0 }, { name: 'a', children: [2] }, { name: 'b', children: [1] }], skins: [{ joints: [1, 2] }] }
    expect(gltfRootMotion(document)?.rootBone).toMatch(/^[ab]$/)
  })
})

const SCENE = 'src/scenes/main.scene.json'
const PREFAB = 'src/characters/hero.character.json'

/** A project with the rig, the slider and the still rig under src/art, and the given files. */
async function riggedProject(files: Record<string, string>): Promise<ProjectValidationReport> {
  const project = await makeProject({ 'src/art/rig.glb': new Uint8Array(await readFile(RIG)), 'src/art/slider.gltf': SLIDER, 'src/art/still.gltf': STILL_RIG, ...files })
  roots.push(project)
  return validateProject(project)
}

const sceneOf = (entities: unknown[]) => JSON.stringify({ waicaScene: 3, render: { space: '3d' }, camera: { kind: 'perspective' }, entities })
const heroOf = (clips: Record<string, unknown>, src = 'src/art/rig.glb', animator: Record<string, unknown> = {}) =>
  JSON.stringify({ waicaPrefab: 1, type: 'character', components: [{ type: 'Model', props: { src } }, { type: 'Animator', props: { clips, ...animator } }] })
const ROOT_CODES = new Set(['invalid-root-motion', 'root-motion-without-skeleton', 'root-motion-without-root-track'])
const rootMotion = (result: ProjectValidationReport) =>
  result.findings.filter((finding) => ROOT_CODES.has(finding.code)).map(({ severity, code, file, ref }) => ({ severity, code, file, ref }))

describe('root motion in validate_project', () => {
  it('passes a clip that moves the root bone, a false and a missing rootMotion', async () => {
    const result = await riggedProject({ [PREFAB]: heroOf({ idle: { rootMotion: true }, walk: { rootMotion: false }, jump: { loop: false } }) })
    expect(rootMotion(result)).toEqual([])
  })

  it('reports a rootMotion that is not true or false, as an error that needs no glb', async () => {
    const result = await riggedProject({ [PREFAB]: heroOf({ idle: { rootMotion: 'yes' }, Fly: { rootMotion: 1 } }) })
    expect(rootMotion(result)).toEqual([
      { severity: 'error', code: 'invalid-root-motion', file: PREFAB, ref: 'characters/hero:Animator.clips.idle.rootMotion' },
      { severity: 'error', code: 'invalid-root-motion', file: PREFAB, ref: 'characters/hero:Animator.clips.Fly.rootMotion' },
    ])
    expect(result.findings.find((finding) => finding.code === 'invalid-root-motion')?.message).toBe(
      'Animator on "characters/hero": clips.idle.rootMotion must be true or false; got "yes", so the clip plays in place. Write true to move the entity by the clip, or remove it.',
    )
  })

  it('warns for a clip with no position track on the root bone, naming the bone', async () => {
    const result = await riggedProject({ [PREFAB]: heroOf({ walk: { rootMotion: true }, Fly: { rootMotion: true } }) })
    expect(rootMotion(result)).toEqual([{ severity: 'warning', code: 'root-motion-without-root-track', file: PREFAB, ref: 'characters/hero:Animator.clips.walk.rootMotion' }])
    expect(result.findings.find((finding) => finding.code === 'root-motion-without-root-track')?.message).toBe(
      'Animator on "characters/hero": clips.walk.rootMotion is true, but clip "walk" never moves the root bone "root" (it has no position track on it), so it plays in place. Remove rootMotion, or pick a clip that travels.',
    )
    // Fly is not a clip of the rig: missing-clip says so, and root motion says nothing more.
    expect(result.findings.filter((finding) => finding.code === 'missing-clip').map(({ ref }) => ref)).toEqual(['Animator.clips.Fly'])
  })

  it('warns for root motion on a model without a skeleton', async () => {
    const result = await riggedProject({ [PREFAB]: heroOf({ Slide: { rootMotion: true } }, 'src/art/slider.gltf') })
    expect(rootMotion(result)).toEqual([{ severity: 'warning', code: 'root-motion-without-skeleton', file: PREFAB, ref: 'characters/hero:Animator.clips.Slide.rootMotion' }])
    expect(result.findings.find((finding) => finding.code === 'root-motion-without-skeleton')?.message).toBe(
      'Animator on "characters/hero": clips.Slide.rootMotion is true, but the Model\'s file has no skeleton, so clip "Slide" plays in place. Remove rootMotion, or use a skinned model.',
    )
  })
})

const turnFindings = (report: ProjectValidationReport) => report.findings.filter(({ code }) => code.includes('root-turn')).map(({ severity, code, ref }) => [severity, code, ref])

it.each(['', 'root'])('accepts a rotation-only clip on the selected root %j', async (rootBone) => {
  const result = await riggedProject({ [PREFAB]: heroOf({ idle: { rootTurn: true } }, 'src/art/still.gltf', { rootBone }) })
  expect(turnFindings(result)).toEqual([])
})

it('checks only the last Model clip with the same name, not rotation channels in a shadowed clip', async () => {
  const model = 'src/art/duplicate.gltf'
  const duplicate = JSON.stringify({
    scenes: [{ nodes: [0, 1] }], nodes: [{ mesh: 0, skin: 0 }, { name: 'root' }], skins: [{ joints: [1] }],
    animations: [{ name: 'pivot', channels: [{ target: { node: 1, path: 'rotation' } }] }, { name: 'pivot', channels: [translates(1)] }],
  })
  const result = await riggedProject({ [model]: duplicate, [PREFAB]: heroOf({ pivot: { rootTurn: true, rootMotion: true } }, model) })
  expect(turnFindings(result)).toEqual([['warning', 'root-turn-without-root-track', 'characters/hero:Animator.clips.pivot.rootTurn']])
  expect(rootMotion(result)).toEqual([])
})

it('checks the boolean with no asset and distinguishes a missing skeleton from a missing rotation track', async () => {
  const result = await riggedProject({
    [PREFAB]: heroOf({ unknown: { rootTurn: 'yes' } }, 'src/art/unknown.glb'),
    'src/characters/slider.character.json': heroOf({ Slide: { rootTurn: true } }, 'src/art/slider.gltf'),
    'src/characters/walker.character.json': heroOf({ idle: { rootTurn: true }, walk: { rootTurn: true }, jump: { rootTurn: false } }),
  })
  expect(turnFindings(result)).toEqual([
    ['error', 'invalid-root-turn', 'characters/hero:Animator.clips.unknown.rootTurn'],
    ['warning', 'root-turn-without-skeleton', 'characters/slider:Animator.clips.Slide.rootTurn'],
    ['warning', 'root-turn-without-root-track', 'characters/walker:Animator.clips.idle.rootTurn'],
    ['warning', 'root-turn-without-root-track', 'characters/walker:Animator.clips.walk.rootTurn'],
  ])
})

it.each(['root', 'leg.L'])('checks the target joint of a bone map that pairs the foreign rotation to %s', async (target) => {
  const file = 'src/art/pivot.gltf'
  const library = { hips: 'root', bones: { Base: target } }
  const result = await riggedProject({
    [file]: JSON.stringify({ scenes: [{ nodes: [0] }], nodes: [{ name: 'Base' }], animations: [{ name: 'pivot', channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }] }] }),
    [PREFAB]: heroOf({ pivot: { rootTurn: true } }, 'src/art/rig.glb', { animationFiles: [{ file, boneMap: 'library' }] }),
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'platformer', boneMaps: { library } }),
  })
  expect(turnFindings(result).map(([, code]) => code)).toEqual(target === 'root' ? [] : ['root-turn-without-root-track'])
})

const COLLISION = 'src/art/collision.gltf'
const COLLIDING_RIG = JSON.stringify({
  asset: { version: '2.0' },
  scenes: [{ nodes: [0, 1] }, { nodes: [4] }],
  nodes: [{ name: 'Hip.01' }, { name: 'Armature', children: [2, 3] }, { name: 'Hip01' }, { name: 'Body', mesh: 0, skin: 0 }, { name: 'Other' }],
  skins: [{ joints: [1, 2, 4] }],
  animations: [{ name: 'travel', channels: [translates(2)] }, { name: 'auxiliary', channels: [translates(0)] }],
})

it('checks the automatic root’s external rotation by its unique binding, not another node’s normalized name', async () => {
  const model = JSON.stringify({
    scenes: [{ nodes: [0, 1, 2] }],
    nodes: [{ name: 'Hip.01' }, { name: 'Hip01' }, { name: 'Body', mesh: 0, skin: 0 }],
    skins: [{ joints: [1] }],
  })
  const moves = 'src/art/moves.gltf'
  const rotate = (node: number) => ({ sampler: 0, target: { node, path: 'rotation' } })
  const library = JSON.stringify({
    scenes: [{ nodes: [0, 1] }], nodes: [{ name: 'Hip.01' }, { name: 'Hip01' }],
    animations: [{ name: 'wrong', channels: [rotate(0)] }, { name: 'right', channels: [rotate(1)] }],
  })
  const suffix = 'src/art/suffix.gltf'
  const suffixOnly = JSON.stringify({ scenes: [{ nodes: [0] }], nodes: [{ name: 'Hip01_1' }], animations: [{ name: 'suffix', channels: [rotate(0)] }] })
  const marked = { wrong: { rootTurn: true }, right: { rootTurn: true }, suffix: { rootTurn: true } }
  const result = await riggedProject({ [COLLISION]: model, [moves]: library, [suffix]: suffixOnly, [PREFAB]: heroOf(marked, COLLISION, { animationFiles: [moves, suffix] }) })
  expect(turnFindings(result)).toEqual([['warning', 'root-turn-without-root-track', 'characters/hero:Animator.clips.wrong.rootTurn']])
  expect(result.findings.filter(({ code }) => ['missing-clip', 'animation-file-skeleton-mismatch', 'animation-file-missing-bones'].includes(code))).toEqual([])
})

it('validates the original joint name despite a binding collision and judges only its own translation channel', async () => {
  const marked = { travel: { rootMotion: true }, auxiliary: { rootMotion: true } }
  const result = await riggedProject({ [COLLISION]: COLLIDING_RIG, [PREFAB]: heroOf(marked, COLLISION, { rootBone: 'Hip01' }) })

  expect(rootMotion(result)).toEqual([
    { severity: 'warning', code: 'root-motion-without-root-track', file: PREFAB, ref: 'characters/hero:Animator.clips.auxiliary.rootMotion' },
  ])
})

it('judges the binding of direct external tracks on the selected joint, ignoring shadowed clips', async () => {
  const moves = 'src/art/moves.gltf'
  const more = 'src/art/more.gltf'
  const library = (tracks: Record<string, number>) => JSON.stringify({
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: 'Hip01' }, { name: 'Hip01_1' }],
    animations: Object.entries(tracks).map(([name, joint]) => ({ name, channels: [translates(joint)] })),
  })
  const marked = { travel: { rootMotion: true }, collision: { rootMotion: true }, stride: { rootMotion: true } }
  const result = await riggedProject({
    [COLLISION]: COLLIDING_RIG,
    [PREFAB]: heroOf(marked, COLLISION, { rootBone: 'Hip01', animationFiles: [moves, more] }),
    [moves]: library({ travel: 0, collision: 0, stride: 1 }),
    [more]: library({ collision: 1 }),
  })
  expect(rootMotion(result)).toEqual([
    { severity: 'warning', code: 'root-motion-without-root-track', file: PREFAB, ref: 'characters/hero:Animator.clips.collision.rootMotion' },
  ])
})

it('does not change clip availability on a rootBone-only override with colliding names', async () => {
  const model = JSON.stringify({
    scenes: [{ nodes: [0] }, { nodes: [1] }], scene: 1,
    nodes: [{ name: 'Hip.01' }, { name: 'Hip01' }], skins: [{ joints: [1] }],
  })
  const travel = 'src/art/travel.gltf'
  const result = await riggedProject({
    [COLLISION]: model,
    [travel]: JSON.stringify({ scenes: [{ nodes: [0] }], nodes: [{ name: 'Hip01' }], animations: [{ name: 'travel', channels: [translates(0)] }] }),
    [PREFAB]: heroOf({}, COLLISION, { animationFiles: [travel], initialClip: 'travel' }),
    [SCENE]: sceneOf([{ name: 'Named', prefab: 'characters/hero', overrides: { Animator: { rootBone: 'Hip01' } } }]),
  })

  expect(result.findings.filter(({ code }) => ['missing-clip', 'animation-file-skeleton-mismatch'].includes(code))).toEqual([])
})

it('keeps other scenes’ joints eligible for legacy mapped clip checks with a named root', async () => {
  const model = JSON.stringify({
    scenes: [{ nodes: [0] }, { nodes: [1] }],
    nodes: [{ name: 'Root' }, { name: 'Spare' }], skins: [{ joints: [0] }, { joints: [1] }],
  })
  const moves = 'src/art/moves.gltf'
  const result = await riggedProject({
    [COLLISION]: model,
    [moves]: JSON.stringify({ scenes: [{ nodes: [0] }], nodes: [{ name: 'Foreign' }], animations: [{ name: 'wave', channels: [translates(0)] }] }),
    [PREFAB]: heroOf({}, COLLISION, { rootBone: 'Root', initialClip: 'wave', animationFiles: [{ file: moves, boneMap: 'library' }] }),
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'platformer', boneMaps: { library: { hips: 'Root', bones: { Foreign: 'Spare' } } } }),
  })

  expect(result.findings.filter(({ code }) => ['missing-clip', 'animation-file-skeleton-mismatch', 'bone-map-unknown-bone', 'invalid-root-motion'].includes(code))).toEqual([])
})

it('does not let an earlier mesh name reserve a later joint’s track binding', async () => {
  const file = 'src/art/travel.gltf'
  const model = JSON.stringify({
    scenes: [{ nodes: [0, 1] }], nodes: [{ mesh: 0 }, { name: 'Hip.01' }],
    skins: [{ joints: [1] }], meshes: [{ name: 'Hip01', primitives: [{ attributes: {} }] }],
  })
  const result = await riggedProject({
    [COLLISION]: model,
    [file]: JSON.stringify({ scenes: [{ nodes: [0] }], nodes: [{ name: 'Hip01' }], animations: [{ name: 'travel', channels: [translates(0)] }] }),
    [PREFAB]: heroOf({ travel: { rootMotion: true } }, COLLISION, { rootBone: 'Hip.01', animationFiles: [file] }),
  })

  expect(rootMotion(result)).toEqual([])
})

it('checks the selected joint without marked clips or with a missing animation file', async () => {
  const result = await riggedProject({
    [COLLISION]: COLLIDING_RIG,
    [PREFAB]: heroOf({}, COLLISION, { rootBone: 'Other' }),
    'src/characters/rider.character.json': heroOf({ pending: { rootMotion: true } }, COLLISION, { rootBone: 'Hip.01', animationFiles: ['src/art/missing.glb'] }),
  })
  const invalid = result.findings.filter(({ code }) => code === 'invalid-root-motion')
  expect(invalid.map(({ severity, ref }) => [severity, ref])).toEqual([
    ['error', 'characters/hero:Animator.rootBone'], ['error', 'characters/rider:Animator.rootBone'],
  ])
  expect(invalid[0]?.message).toContain(`rootBone "Other" is not a joint in the loaded scene of Model "${COLLISION}"`)
})

it('rechecks the effective name and tracks after bone-only and Model-only overrides', async () => {
  const result = await riggedProject({
    [COLLISION]: COLLIDING_RIG,
    [PREFAB]: heroOf({ travel: { rootMotion: true } }, COLLISION, { rootBone: 'Hip01' }),
    [SCENE]: sceneOf([
      { name: 'Bone', prefab: 'characters/hero', overrides: { Animator: { rootBone: 'Armature' } } },
      { name: 'Swap', prefab: 'characters/hero', overrides: { Model: { src: 'src/art/still.gltf' }, Animator: { clips: {} } } },
      { name: 'ModelOnly', prefab: 'characters/hero', overrides: { Model: { src: 'src/art/still.gltf' } } },
      { name: 'BadType', prefab: 'characters/hero', overrides: { Animator: { rootBone: 2 } } },
      { name: 'Auto', prefab: 'characters/hero', overrides: { Animator: { rootBone: '' } } },
    ]),
  })
  expect(rootMotion(result).map(({ code, ref }) => [code, ref])).toEqual([
    ['root-motion-without-root-track', 'Bone:Animator.clips.travel.rootMotion'],
    ['invalid-root-motion', 'Swap:Animator.rootBone'],
    ['invalid-root-motion', 'ModelOnly:Animator.rootBone'],
    ['invalid-root-motion', 'BadType:Animator.rootBone'],
    ['root-motion-without-root-track', 'Auto:Animator.clips.travel.rootMotion'],
  ])
})

describe('root motion on a scene entity', () => {
  it('is checked again only for a changed clips or a changed file', async () => {
    const result = await riggedProject({
      [PREFAB]: heroOf({ walk: { rootMotion: true } }),
      'src/characters/rider.character.json': heroOf({ idle: { rootMotion: true } }),
      [SCENE]: sceneOf([
        { name: 'Hero', prefab: 'characters/hero', position: [0, 0, 0] },
        { name: 'Blended', prefab: 'characters/hero', position: [2, 0, 0], overrides: { Animator: { blends: {} } } },
        { name: 'Swapped', prefab: 'characters/rider', position: [4, 0, 0], overrides: { Model: { src: 'src/art/still.gltf' } } },
        { name: 'Retimed', prefab: 'characters/rider', position: [6, 0, 0], overrides: { Animator: { clips: { jump: { rootMotion: true }, idle: { rootMotion: 'on' } } } } },
      ]),
    })
    expect(rootMotion(result)).toEqual([
      { severity: 'warning', code: 'root-motion-without-root-track', file: PREFAB, ref: 'characters/hero:Animator.clips.walk.rootMotion' },
      { severity: 'warning', code: 'root-motion-without-root-track', file: SCENE, ref: 'Swapped:Animator.clips.idle.rootMotion' },
      { severity: 'error', code: 'invalid-root-motion', file: SCENE, ref: 'Retimed:Animator.clips.idle.rootMotion' },
      { severity: 'warning', code: 'root-motion-without-root-track', file: SCENE, ref: 'Retimed:Animator.clips.jump.rootMotion' },
    ])
  })
})
