import * as engine from '@waica/engine'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const FILE = 'src/scenes/main.scene.json'
const PREFAB = 'src/characters/hero.character.json'
const MODEL = { type: 'Model', props: { src: 'src/art/rig.gltf' } }
const WALKING = [{ type: 'Animator' }, { type: 'Collider' }, { type: 'RigidBody', props: { type: 'kinematic' } }]
const bones = (...names: string[]) => names.map((bone) => ({ bone, radius: 0.1, height: 0.3 }))
const ragdoll = (...names: string[]) => ({ type: 'Ragdoll', props: { bones: bones(...names) } })

/** Two scenes, with a joint in the effective scene that is only bound by the *other* skin. */
const RIG = {
  asset: { version: '2.0' }, scene: 0,
  scenes: [{ nodes: [0, 1, 5] }, { nodes: [3, 4] }],
  nodes: [{ mesh: 0, skin: 0 }, { name: 'Root', children: [2] }, { name: 'leg.L' }, { mesh: 0, skin: 1 }, { name: 'OtherScene' }, { name: 'OtherSkin' }],
  skins: [{ joints: [1, 2] }, { joints: [4, 5] }],
}

async function report(entities: unknown[], prefab: object = { components: [ragdoll('Root', 'leg.L')] }) {
  const root = await makeProject({
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'third-person' }),
    'src/art/rig.gltf': JSON.stringify(RIG),
    'src/art/ambiguous.gltf': JSON.stringify({ ...RIG, nodes: [...RIG.nodes.slice(0, 5), { name: 'legL' }], skins: [{ joints: [1, 2, 5] }, { joints: [4] }] }),
    [FILE]: JSON.stringify({ waicaScene: 3, render: { space: '3d' }, entities }),
    [PREFAB]: JSON.stringify({ waicaPrefab: 1, type: 'character', ...prefab }),
  })
  roots.push(root)
  return (await validateProject(root)).findings
}

it('accepts the Knight preset with no project bone maps, explicit names, and a prefab completed at its instance', async () => {
  const findings = await report([
    { name: 'Knight', components: [{ type: 'Model', props: { src: 'waica:tp-knight' } }, ...WALKING, { type: 'Ragdoll', props: { preset: 'waica:tp-knight' } }] },
    { name: 'Explicit', components: [MODEL, ...WALKING, ragdoll('legL', 'Root')] },
    { name: 'Completed', prefab: 'characters/hero', components: [MODEL, ...WALKING] },
  ])
  expect(findings.filter(({ code }) => code === 'invalid-ragdoll' || code === 'unknown-component')).toEqual([])
})

const carrier = (name: string, ...names: string[]) => ({ name, components: [MODEL, ...WALKING, ragdoll(...names)] })
const childWith = (name: string, patch: object) => ({ name, prefab: 'characters/hero', childOverrides: { Doll: patch } })

it('reports the effective scene or child override and why a ragdoll cannot mount', async () => {
  const findings = await report([
    carrier('Other scene', 'Root', 'OtherScene'), carrier('Unused skin', 'Root', 'OtherSkin'), carrier('Alias', 'Root', 'leg.L', 'legL'),
    childWith('Changed list', { Ragdoll: { bones: bones('Root', 'not-there') } }),
    childWith('Changed model', { Model: { src: 'src/art/ambiguous.gltf' } }),
    childWith('Changed mass', { RigidBody: { mass: 0.001 } }),
    childWith('Bad size', { Ragdoll: { bones: [...bones('leg.L'), { bone: 'Root', radius: 1, height: 0.5 }] } }),
    { name: 'No animator', components: [MODEL, ragdoll('Root', 'leg.L')] }, carrier('Not articulated', 'Root'),
  ], { components: [], children: [{ name: 'Doll', components: [MODEL, ...WALKING, ragdoll('Root', 'leg.L')] }] })
  const invalid = findings.filter(({ code }) => code === 'invalid-ragdoll')
  expect(invalid.map(({ ref, file }) => [ref, file])).toEqual([
    ['Other scene', FILE], ['Unused skin', FILE], ['Alias', FILE], ['Changed list › Doll', FILE], ['Changed model › Doll', FILE],
    ['Changed mass › Doll', FILE], ['Bad size › Doll', FILE], ['No animator', FILE], ['Not articulated', FILE],
  ])
  const causes = ['OtherScene', 'OtherSkin', 'repeated joint', 'not-there', 'ambiguous', 'mass', 'radius', 'needs an Animator', '2 to 64']
  for (const [index, cause] of causes.entries()) expect(invalid[index]?.message).toContain(cause)
})

it('does not check a prefab rig against a bone list that its instance overrides', async () => {
  const base = [MODEL, ...WALKING, ragdoll('Root', 'OtherSkin')]
  const patch = { Ragdoll: { bones: bones('Root', 'leg.L') } }
  const findings = await report([
    { ...childWith('Repaired', patch), overrides: patch },
    { name: 'Unchanged', prefab: 'characters/hero' },
  ], { components: base, children: [{ name: 'Doll', components: base }] })
  expect(findings.filter(({ code }) => code === 'invalid-ragdoll').map(({ file, ref }) => [file, ref])).toEqual([
    [FILE, 'Unchanged'], [FILE, 'Unchanged › Doll'],
  ])
})

it('checks an omitted prefab list only after applying instance overrides', async () => {
  const prefab = 'characters/hero'
  const findings = await report([
    { name: 'Configured', prefab, overrides: { Ragdoll: { bones: bones('Root', 'leg.L') } } },
    { name: 'Unconfigured', prefab },
  ], { components: [MODEL, ...WALKING, { type: 'Ragdoll' }] })
  const invalid = findings.filter(({ code }) => code === 'invalid-ragdoll')
  expect(invalid.map(({ file, ref }) => [file, ref])).toEqual([[FILE, 'Unconfigured']])
  expect(invalid[0]?.message).toContain('2 to 64')
})

it('leaves a prefab that writes an empty list to the instance that completes it', async () => {
  const prefab = 'characters/hero'
  const findings = await report([
    { name: 'Listed', prefab, overrides: { Ragdoll: { bones: bones('Root', 'leg.L') } } },
    { name: 'Preset', prefab, overrides: { Ragdoll: { preset: 'waica:tp-knight' }, Model: { src: 'waica:tp-knight' } } },
  ], { components: [MODEL, ...WALKING, { type: 'Ragdoll', props: { bones: [] } }] })

  expect(findings.filter(({ code }) => code === 'invalid-ragdoll')).toEqual([])
})

it('resolves the same bones once whatever order each instance lists them in', async () => {
  const resolve = vi.spyOn(engine, 'resolveRagdoll')
  try {
    const prefab = 'characters/hero'
    const orders = [['Root', 'leg.L'], ['leg.L', 'Root']]
    const instances = Array.from({ length: 16 }, (_, index) => ({ name: `Doll ${index}`, prefab, overrides: { Ragdoll: { bones: bones(...(orders[index % 2] ?? [])) } } }))
    const findings = await report(instances, { components: carrier('Doll', 'Root', 'leg.L').components })
    expect(findings.filter(({ code }) => code === 'invalid-ragdoll')).toEqual([])
    expect(resolve).toHaveBeenCalledOnce()
  } finally {
    resolve.mockRestore()
  }
})

it('resolves the same model and list once for many prefab instances', async () => {
  const resolve = vi.spyOn(engine, 'resolveRagdoll')
  try {
    const prefab = 'characters/hero'
    const instances = Array.from({ length: 64 }, (_, index) => ({ name: `Doll ${index}`, prefab }))
    const findings = await report(instances, { components: carrier('Doll', 'Root', 'leg.L').components })
    expect(findings.filter(({ code }) => code === 'invalid-ragdoll')).toEqual([])
    expect(resolve).toHaveBeenCalledOnce()
  } finally {
    resolve.mockRestore()
  }
})

it('reports a repeated authored bone on a prefab that has no scene instance', async () => {
  const findings = await report([], { components: [ragdoll('Root', 'Root')] })
  const invalid = findings.filter(({ code }) => code === 'invalid-ragdoll')
  expect(invalid.map(({ file }) => file)).toEqual([PREFAB])
  expect(invalid[0]?.message).toContain('bone "Root" selects a repeated joint')
})

it('checks a prefab child capsule with scale inherited from the scene and its prefab parent', async () => {
  const instance = { prefab: 'characters/hero' }
  const findings = await report([
    { ...instance, name: 'Fits' }, { ...instance, name: 'Tiny', parent: 'Frame' }, { name: 'Frame', scale: [0.01, 0.01, 0.01] },
  ], { components: [], children: [
    { ...carrier('Doll', 'Root', 'leg.L'), parent: 'Holder' }, { name: 'Holder', scale: [0.1, 0.1, 0.1] },
  ] })
  const invalid = findings.filter(({ code }) => code === 'invalid-ragdoll')
  expect(invalid.map(({ file, ref }) => [file, ref])).toEqual([[FILE, 'Tiny › Doll']])
  expect(invalid[0]?.message).toContain('after scaling')
})

it('reports intrinsic capsule errors on an unused prefab without an Animator', async () => {
  const invalid = { type: 'Ragdoll', props: { bones: [...bones('Root'), { bone: 'leg.L', radius: -1, height: 0.3 }] } }
  const findings = await report([], { components: [invalid], children: [{ name: 'Doll', components: [invalid] }] })
  const errors = findings.filter(({ code }) => code === 'invalid-ragdoll')
  expect(errors.map(({ file }) => file)).toEqual([PREFAB, PREFAB])
  expect(errors[1]?.ref).toBe('Doll')
  for (const { message } of errors) expect(message).toContain('radius')
})
