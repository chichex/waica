import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

// Issue #362, ADR 0061: validate_project over a prefab that holds children,
// and over the child overrides a scene instance gives them.

const here = path.dirname(fileURLToPath(import.meta.url))
const RIG = path.resolve(here, '../../engine/fixtures/rig.glb')
const TWINS = path.resolve(here, '../../engine/fixtures/twin-hands.gltf')

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

type Finding = { severity: string; code: string; file: string; ref?: string; message: string }

const CODES = new Set([
  'invalid-prefab-child', 'duplicate-child-name', 'missing-parent', 'ambiguous-parent', 'parent-cycle', 'unknown-bone',
  'bone-without-parent', 'parented-rigid-body', 'unknown-component', 'invalid-entity-transform', 'override-key-not-in-prefab',
  'component-space-mismatch', 'invalid-collider-param', 'missing-model',
])

const RIG_MODEL = { type: 'Model', props: { src: 'src/art/rig.glb' } }
const BOX = { type: 'Model', props: { shape: 'box' } }

/** Every finding of a third-person project whose `src/characters/hero.character.json` holds `children` under a rigged root, and whose scene holds `entities`. */
async function allFindingsOf(children: unknown, entities: unknown[] = [], root: unknown[] = [RIG_MODEL]): Promise<Finding[]> {
  const prefab = { waicaPrefab: 1, type: 'character', components: root, children }
  const scene = { waicaScene: 3, render: { space: '3d' }, camera: { kind: 'perspective' }, entities }
  const project = await makeProject({
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'third-person' }),
    'src/art/rig.glb': new Uint8Array(await readFile(RIG)),
    'src/characters/hero.character.json': JSON.stringify(prefab),
    'src/scenes/main.scene.json': JSON.stringify(scene),
  })
  roots.push(project)
  const { findings } = await validateProject(project)
  return findings.map(({ severity, code, file, ref, message }) => ({ severity, code, file, ref, message }))
}

/** The findings of such a project with a code of CODES: the ones about a prefab's children. */
async function findingsOf(children: unknown, entities: unknown[] = [], root: unknown[] = [RIG_MODEL]): Promise<Finding[]> {
  return (await allFindingsOf(children, entities, root)).filter((finding) => CODES.has(finding.code))
}

const brief = (findings: Finding[]) => findings.map(({ severity, code, ref }) => ({ severity, code, ref }))

describe('a prefab’s children', () => {
  it('accept a sword on the root’s bone, a blade and a guard under it, and instances that override the blade', async () => {
    const findings = await findingsOf(
      [{ name: 'Sword', bone: 'leg.L' }, { name: 'Blade', parent: 'Sword', position: [0, 0.6, 0], components: [BOX] }, { name: 'Guard', parent: 'Sword', components: [BOX] }],
      [{ name: 'Hero', prefab: 'characters/hero', childOverrides: { Blade: { Model: { color: '#d4af37' } } } }],
    )
    expect(findings).toEqual([])
  })

  it('report a parent no child is named and a cycle as errors, under the prefab file', async () => {
    const findings = await findingsOf([{ name: 'Lost', parent: 'Nobody' }, { name: 'A', parent: 'B' }, { name: 'B', parent: 'A' }])
    expect(brief(findings)).toEqual([
      { severity: 'error', code: 'missing-parent', ref: 'Lost' },
      { severity: 'error', code: 'parent-cycle', ref: 'A' },
      { severity: 'error', code: 'parent-cycle', ref: 'B' },
    ])
    expect(findings.every((finding) => finding.file === 'src/characters/hero.character.json')).toBe(true)
    expect(findings[0]?.message).toBe('Child "Lost" hangs from "Nobody", which no child of the prefab is named; it hangs from the prefab\'s root.')
  })

})

describe('a prefab’s children list', () => {
  it('report a list that is not one, an unnamed child, a child that names a prefab, and a name two children share', async () => {
    expect(brief(await findingsOf({ name: 'Sword' }))).toEqual([{ severity: 'error', code: 'invalid-prefab-child', ref: 'characters/hero' }])
    const findings = await findingsOf([{ position: [0, 1] }, { name: 'Rider', prefab: 'characters/hero' }, { name: 'Gem' }, { name: 'Gem' }, { name: 'Glow', parent: 'Gem' }])
    expect(brief(findings)).toEqual([
      { severity: 'error', code: 'invalid-prefab-child', ref: 'characters/hero' },
      { severity: 'error', code: 'invalid-prefab-child', ref: 'characters/hero' },
      { severity: 'warning', code: 'duplicate-child-name', ref: 'Gem' },
      { severity: 'warning', code: 'ambiguous-parent', ref: 'Glow' },
    ])
    expect(findings[0]?.message).toBe('Prefab "characters/hero": its child child[0] has no name; it is skipped.')
    expect(findings[1]?.message).toBe('Prefab "characters/hero": its child "Rider" sets "prefab", which a child does not take: it holds its own components, and they are ignored.')
  })

})

describe('a prefab child’s bone, components and body', () => {
  it('report a bone the Model it hangs from does not have: the root’s, or another child’s', async () => {
    const findings = await findingsOf([{ name: 'Sword', bone: 'hand.R' }, { name: 'Crate', components: [BOX] }, { name: 'Lid', parent: 'Crate', bone: 'top' }])
    expect(brief(findings)).toEqual([
      { severity: 'error', code: 'unknown-bone', ref: 'Sword' },
      { severity: 'error', code: 'unknown-bone', ref: 'Lid' },
    ])
    expect(findings[0]?.message).toBe('Child "Sword" hangs from the bone "hand.R": "src/art/rig.glb" has no node of that name; its nodes are Rig, root, legL, legR. It hangs from its parent itself.')
  })

  it('check each child’s components and transform as a prefab’s own, and warn of a Rigid Body its root will not carry', async () => {
    const findings = await findingsOf([
      { name: 'Gizmo', position: [1], components: [{ type: 'NoSuchThing' }] },
      { name: 'Crate', components: [{ type: 'Collider' }, { type: 'RigidBody' }] },
    ])
    expect(brief(findings)).toEqual([
      { severity: 'warning', code: 'parented-rigid-body', ref: 'Crate' },
      { severity: 'error', code: 'invalid-entity-transform', ref: 'Gizmo' },
      { severity: 'error', code: 'unknown-component', ref: 'Gizmo' },
    ])
  })
})

describe('child overrides', () => {
  it('report a child the prefab does not have and a component the child lacks', async () => {
    const findings = await findingsOf(
      [{ name: 'Blade', components: [BOX] }],
      [{ name: 'Hero', prefab: 'characters/hero', childOverrides: { Bladee: { Model: { color: '#fff' } }, Blade: { Collider: { radius: 1 } } } }],
    )
    expect(findings.map(({ code, file, message }) => ({ code, file, message }))).toEqual([
      { code: 'override-key-not-in-prefab', file: 'src/scenes/main.scene.json', message: 'Child override "Bladee" names no child of prefab "characters/hero".' },
      { code: 'override-key-not-in-prefab', file: 'src/scenes/main.scene.json', message: 'Child override "Collider" of "Blade" is not a component of that child in prefab "characters/hero".' },
    ])
  })

  it('check the props they set as an instance’s overrides are checked, and the model files they name', async () => {
    const findings = await findingsOf(
      [{ name: 'Blade', components: [BOX, { type: 'Collider' }] }],
      [{ name: 'Hero', prefab: 'characters/hero', childOverrides: { Blade: { Collider: { radius: -1 }, Model: { src: 'src/art/missing.glb' } } } }],
    )
    expect(brief(findings)).toEqual([
      { severity: 'error', code: 'invalid-collider-param', ref: 'Hero › Blade:Collider.radius' },
      { severity: 'error', code: 'missing-model', ref: 'Model.src' },
    ])
  })

  it('report a 2D component a prefab child brings into a 3D scene', async () => {
    const findings = await findingsOf([{ name: 'Glow', components: [{ type: 'Sprite' }] }], [{ name: 'Hero', prefab: 'characters/hero' }])
    expect(findings.filter((finding) => finding.code === 'component-space-mismatch').map(({ ref, message }) => ({ ref, message }))).toEqual([
      { ref: 'Hero', message: 'Entity "Hero"\'s prefab child "Glow" has component "Sprite", a 2D component, in a 3d scene.' },
    ])
  })
})

// Review of PR #371: a child gets every check a prefab's own components get,
// and on each instance the checks a scene entity gets on what it ends up with.

/** The findings of `code`, as severity, ref and file. */
const withCode = (findings: Finding[], code: string) => findings.filter((finding) => finding.code === code).map(({ severity, ref, file }) => ({ severity, ref, file }))

const PREFAB_FILE = 'src/characters/hero.character.json'
const SCENE_FILE = 'src/scenes/main.scene.json'
const HERO = { name: 'Hero', prefab: 'characters/hero' }

describe('a prefab child’s components, checked as a prefab’s own', () => {
  it('report a SceneTransition to a scene the Project does not have, and a Door nothing opens', async () => {
    const findings = await allFindingsOf([
      { name: 'Gate', components: [{ type: 'SceneTransition', props: { scene: 'nowhere', trigger: 'interact' } }] },
      { name: 'Hatch', components: [{ type: 'Door', props: { trigger: 'interact' } }] },
    ])
    expect(withCode(findings, 'unknown-scene-transition-target')).toEqual([{ severity: 'warning', ref: 'nowhere', file: PREFAB_FILE }])
    expect(withCode(findings, 'scene-transition-missing-interactable')).toEqual([{ severity: 'warning', ref: 'Gate', file: PREFAB_FILE }])
    expect(withCode(findings, 'door-interact-never-opens')).toEqual([{ severity: 'warning', ref: 'Hatch:Door.trigger', file: PREFAB_FILE }])
  })

  it('report a Spawner that spawns the prefab that holds it', async () => {
    const findings = await allFindingsOf([{ name: 'Nest', components: [{ type: 'Spawner', props: { prefab: 'characters/hero' } }] }])
    expect(withCode(findings, 'spawner-loop')).toEqual([{ severity: 'warning', ref: 'characters/hero:Spawner.prefab', file: PREFAB_FILE }])
  })
})

describe('a prefab child on an instance, checked as a scene entity', () => {
  it('report a body or an Animator its composition leaves without what it needs, on each instance in 3D', async () => {
    const children = [{ name: 'Arm', components: [{ type: 'RigidBody' }] }, { name: 'Puppet', components: [BOX, { type: 'Animator' }] }]
    const findings = await allFindingsOf(children, [HERO, { name: 'Twin', prefab: 'characters/hero' }])
    expect(withCode(findings, 'rigid-body-without-collider')).toEqual(['Hero › Arm', 'Twin › Arm'].map((ref) => ({ severity: 'error', ref, file: SCENE_FILE })))
    expect(withCode(findings, 'animator-without-model')).toEqual(['Hero › Puppet', 'Twin › Puppet'].map((ref) => ({ severity: 'error', ref, file: SCENE_FILE })))
  })

  it('accept an instance whose child override completes the composition', async () => {
    const findings = await allFindingsOf([{ name: 'Puppet', components: [BOX, { type: 'Animator' }] }], [{ ...HERO, childOverrides: { Puppet: { Model: { src: 'src/art/rig.glb' } } } }])
    expect(withCode(findings, 'animator-without-model')).toEqual([])
  })

  it('report the clips, the state machine, the wiring and the SceneTransition a child override breaks', async () => {
    const puppet = { name: 'Puppet', components: [RIG_MODEL, { type: 'Animator' }, { type: 'StateMachine', props: { initial: 'idle', states: { idle: {} } } }, { type: 'SceneTransition', props: { scene: 'main' } }, { type: 'Door' }] }
    const childOverrides = { Puppet: { Animator: { initialClip: 'Fly' }, StateMachine: { states: { idle: {}, dash: { clip: 'Dash' } } }, SceneTransition: { scene: 'nowhere' }, Door: { trigger: 'interact' } } }
    const plain = await allFindingsOf([puppet], [HERO])
    expect(['missing-clip', 'unknown-scene-transition-target', 'door-interact-never-opens'].flatMap((code) => withCode(plain, code))).toEqual([])
    const findings = await allFindingsOf([puppet], [{ ...HERO, childOverrides }])
    expect(withCode(findings, 'missing-clip')).toEqual([
      { severity: 'error', ref: 'StateMachine.states.dash.clip', file: SCENE_FILE },
      { severity: 'error', ref: 'Animator.initialClip', file: SCENE_FILE },
    ])
    expect(withCode(findings, 'unknown-scene-transition-target')).toEqual([{ severity: 'warning', ref: 'nowhere', file: SCENE_FILE }])
    expect(withCode(findings, 'door-interact-never-opens')).toEqual([{ severity: 'warning', ref: 'Hero › Puppet:Door.trigger', file: SCENE_FILE }])
  })
})

describe('a prefab child’s bone on a glb that repeats a name (ADR 0060)', () => {
  it('warn about a name the root’s glb repeats, and accept a Bone Path that names one node', async () => {
    const findingsFor = async (bone: string): Promise<Finding[]> => {
      const prefab = { waicaPrefab: 1, type: 'character', components: [{ type: 'Model', props: { src: 'src/art/twins.gltf' } }], children: [{ name: 'Sword', bone }] }
      const project = await makeProject({
        'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'third-person' }),
        'src/art/twins.gltf': await readFile(TWINS, 'utf8'),
        'src/characters/pair.character.json': JSON.stringify(prefab),
      })
      roots.push(project)
      return (await validateProject(project)).findings.filter((finding) => finding.code.endsWith('-bone'))
    }
    expect((await findingsFor('hand.r')).map(({ severity, code, ref, message }) => ({ severity, code, ref, message }))).toEqual([{
      severity: 'warning',
      code: 'ambiguous-bone',
      ref: 'Sword',
      message: 'Child "Sword" hangs from the bone "hand.r", which names 2 nodes of "src/art/twins.gltf"; it hangs from the first. A path names each one: Knight/hand.r, Squire/hand.r.',
    }])
    expect(await findingsFor('Squire/hand.r')).toEqual([])
  })
})
