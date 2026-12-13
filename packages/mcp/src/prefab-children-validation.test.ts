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

/** The findings of a third-person project whose `src/characters/hero.character.json` holds `children` under a rigged root, and whose scene holds `entities`. */
async function findingsOf(children: unknown, entities: unknown[] = [], root: unknown[] = [RIG_MODEL]): Promise<Finding[]> {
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
  return findings.filter((finding) => CODES.has(finding.code)).map(({ severity, code, file, ref, message }) => ({ severity, code, file, ref, message }))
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
