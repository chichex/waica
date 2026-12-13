import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

// Issue #299, ADR 0050: validate_project over scene entities that hang from others.

const here = path.dirname(fileURLToPath(import.meta.url))
const RIG = path.resolve(here, '../../engine/fixtures/rig.glb')
const TWINS = path.resolve(here, '../../engine/fixtures/twin-hands.gltf')

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const CODES = new Set(['missing-parent', 'ambiguous-parent', 'parent-cycle', 'unknown-bone', 'ambiguous-bone', 'bone-without-parent', 'parented-rigid-body'])

type Finding = { severity: string; code: string; ref?: string; message: string }

/** The nesting findings of a project whose main scene holds `entities`, with the rig under src/art and the given prefabs. */
async function nestingFindings(entities: unknown[], space: '2d' | '3d' = '3d', files: Record<string, string> = {}): Promise<Finding[]> {
  const scene = { waicaScene: 3, render: { space }, ...(space === '3d' ? { camera: { kind: 'perspective' } } : {}), entities }
  const project = await makeProject({ 'src/art/rig.glb': new Uint8Array(await readFile(RIG)), 'src/scenes/main.scene.json': JSON.stringify(scene), ...files })
  roots.push(project)
  const result = await validateProject(project)
  return result.findings.filter((finding) => CODES.has(finding.code)).map(({ severity, code, ref, message }) => ({ severity, code, ref, message }))
}

const brief = (findings: Finding[]) => findings.map(({ severity, code, ref }) => ({ severity, code, ref }))

const RIG_MODEL = { type: 'Model', props: { src: 'src/art/rig.glb' } }

describe('parents', () => {
  it('accept a scene whose children name entities it has, before or after them', async () => {
    expect(await nestingFindings([{ name: 'Lamp', parent: 'Shuttle' }, { name: 'Shuttle' }, { name: 'Bulb', parent: 'Lamp' }], '2d')).toEqual([])
  })

  it('report a missing parent and a cycle as errors, a shared parent name as a warning', async () => {
    const findings = await nestingFindings([
      { name: 'Lamp', parent: 'Shutle' },
      { name: 'A', parent: 'B' },
      { name: 'B', parent: 'A' },
      { name: 'Coin' },
      { name: 'Coin' },
      { name: 'Glow', parent: 'Coin' },
    ], '2d')
    expect(brief(findings)).toEqual([
      { severity: 'error', code: 'missing-parent', ref: 'Lamp' },
      { severity: 'error', code: 'parent-cycle', ref: 'A' },
      { severity: 'error', code: 'parent-cycle', ref: 'B' },
      { severity: 'warning', code: 'ambiguous-parent', ref: 'Glow' },
    ])
    expect(findings[0]?.message).toBe('Entity "Lamp" hangs from "Shutle", which no entity of the scene is named; it spawns as a root.')
  })
})

describe('bones', () => {
  it('accept a node of the parent’s glb, by its glTF name or three’s, the parent’s Model from its prefab too', async () => {
    const prefab = JSON.stringify({ waicaPrefab: 1, type: 'character', components: [RIG_MODEL] })
    expect(await nestingFindings([
      { name: 'Hero', components: [RIG_MODEL] },
      { name: 'Boot', parent: 'Hero', bone: 'leg.L' },
      { name: 'Villain', prefab: 'characters/villain' },
      { name: 'Spur', parent: 'Villain', bone: 'legR' },
    ], '3d', { 'src/characters/villain.character.json': prefab })).toEqual([])
  })

  it('report a node the glb does not have, listing the ones it has', async () => {
    const findings = await nestingFindings([{ name: 'Hero', components: [RIG_MODEL] }, { name: 'Sword', parent: 'Hero', bone: 'hand.R' }])
    expect(findings).toEqual([{
      severity: 'error',
      code: 'unknown-bone',
      ref: 'Sword',
      message: 'Entity "Sword" hangs from the bone "hand.R": "src/art/rig.glb" has no node of that name; its nodes are Rig, root, legL, legR. It hangs from its parent itself.',
    }])
  })

  it('report a bone on a parent with no glTF Model, in a 2D scene, and one with no parent', async () => {
    const box = { type: 'Model', props: { shape: 'box' } }
    expect(brief(await nestingFindings([{ name: 'Crate', components: [box] }, { name: 'Lid', parent: 'Crate', bone: 'top' }, { name: 'Loose', bone: 'top' }]))).toEqual([
      { severity: 'error', code: 'unknown-bone', ref: 'Lid' },
      { severity: 'warning', code: 'bone-without-parent', ref: 'Loose' },
    ])
    expect(brief(await nestingFindings([{ name: 'Hero' }, { name: 'Hat', parent: 'Hero', bone: 'head' }], '2d'))).toEqual([
      { severity: 'error', code: 'unknown-bone', ref: 'Hat' },
    ])
  })
})

describe('bones named by a path (issue #361, ADR 0060)', () => {
  const TWINS_MODEL = { type: 'Model', props: { src: 'src/art/twins.gltf' } }

  /** The nesting findings of `Sword` hung from `bone` of `Pair`, which draws `document` (the twin-hands fixture by default). */
  async function swordFindings(bone: string, document?: unknown): Promise<Finding[]> {
    const gltf = document === undefined ? await readFile(TWINS, 'utf8') : JSON.stringify(document)
    const entities = [{ name: 'Pair', components: [TWINS_MODEL] }, { name: 'Sword', parent: 'Pair', bone }]
    return nestingFindings(entities, '3d', { 'src/art/twins.gltf': gltf })
  }

  it('accept a path that names one node: a name under the names of nodes above it', async () => {
    for (const bone of ['Knight/hand.r', 'Squire/hand.r', 'Squire/arm/hand.r', 'Squire/handr', 'arm']) {
      expect(await swordFindings(bone), bone).toEqual([])
    }
  })

  it('warn about a name several nodes share, naming each by a path that tells it apart', async () => {
    expect(await swordFindings('hand.r')).toEqual([{
      severity: 'warning',
      code: 'ambiguous-bone',
      ref: 'Sword',
      message: 'Entity "Sword" hangs from the bone "hand.r", which names 2 nodes of "src/art/twins.gltf"; it hangs from the first. A path names each one: Knight/hand.r, Squire/hand.r.',
    }])
  })

  it('say so when no path tells nodes apart, as siblings of one name', async () => {
    const document = { scenes: [{ nodes: [0] }], nodes: [{ name: 'Box', children: [1, 2] }, { name: 'slot' }, { name: 'slot' }] }
    expect((await swordFindings('Box/slot', document)).map((finding) => finding.message)).toEqual([
      'Entity "Sword" hangs from the bone "Box/slot", which names 2 nodes of "src/art/twins.gltf"; it hangs from the first. No path tells them apart: they hang from nodes of the same names.',
    ])
  })

  it('report a path no node lies at as an unknown bone, listing the names once', async () => {
    expect(await swordFindings('Knight/arm/hand.r')).toEqual([{
      severity: 'error',
      code: 'unknown-bone',
      ref: 'Sword',
      message: 'Entity "Sword" hangs from the bone "Knight/arm/hand.r": "src/art/twins.gltf" has no node at that path; its nodes are Knight, handr, Squire, arm. It hangs from its parent itself.',
    }])
  })
})

it('warns that a 3D child’s Rigid Body is not carried by its parent', async () => {
  const findings = await nestingFindings([
    { name: 'Cart', components: [{ type: 'Collider' }] },
    { name: 'Crate', parent: 'Cart', components: [{ type: 'Collider' }, { type: 'RigidBody' }] },
  ])
  expect(brief(findings)).toEqual([{ severity: 'warning', code: 'parented-rigid-body', ref: 'Crate' }])
})
