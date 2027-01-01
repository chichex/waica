import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import namedHinges from '../../engine/fixtures/hinges-by-name.json'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

async function findingsOf(entities: unknown[], withPrefab = false) {
  const project = await makeProject({
    'src/scenes/main.scene.json': JSON.stringify({ ...namedHinges.scene, entities }),
    ...(withPrefab ? { 'src/objects/gate.object.json': JSON.stringify(namedHinges.prefabs['objects/gate']) } : {}),
  })
  roots.push(project)
  const { findings } = await validateProject(project)
  return findings.filter(({ code }) => code === 'invalid-rigid-body-param')
}

const leafWith = (name: string, props: Record<string, unknown>, collider: { type: string; props?: Record<string, unknown> }[] = [{ type: 'Collider' }]) => ({
  name, components: [...collider, { type: 'RigidBody', props: { hingeEnabled: true, ...props } }],
})

describe('hinge target validation', () => {
  it('resolves the same saved scene as the engine, including same-instance names and a scene fallback', async () => {
    expect(await findingsOf(namedHinges.scene.entities, true)).toEqual([])
  })

  it('rejects empty, malformed, ambiguous, own, missing and body-less targets', async () => {
    const cases = { Empty: '', Malformed: 42, Own: 'Own', Ambiguous: 'Gate', Missing: 'Absent', Bodyless: 'Decoration' }
    const leaves = Object.entries(cases).map(([name, hingeTarget]) => leafWith(name, { hingeTarget }))
    const findings = await findingsOf([...namedHinges.scene.entities, ...leaves, leafWith('World', {})], true)
    expect(findings.map(({ ref }) => ref)).toEqual(Object.keys(cases).map((name) => `${name}:RigidBody.hingeTarget`))
  })

  it('accepts null as a world anchor overriding a named prefab target', async () => {
    const instance = { name: 'Gate', prefab: 'objects/gate', overrides: { RigidBody: { hingeTarget: null } } }
    expect(await findingsOf([instance], true)).toEqual([])
  })

  it('rejects a local body-less match even if there is a valid target in the scene', async () => {
    const instance = { name: 'Gate', prefab: 'objects/gate', childOverrides: { Frame: { Collider: { size: [0, 1, 1] } } } }
    const outside = { name: 'Frame', components: [{ type: 'Collider' }] }
    const [finding] = await findingsOf([instance, outside], true)
    expect(finding?.ref).toBe('Gate:RigidBody.hingeTarget')
    expect(finding?.message).toContain('cannot create a physics body')
  })
})

it('validates ball targets and pivots without reading hinge-only limits or axis', async () => {
  const cases = { Own: 'Own', Ambiguous: 'Gate', Missing: 'Absent', Bodyless: 'Decoration' }
  const leaves = Object.entries(cases).map(([name, hingeTarget]) => leafWith(name, { hingeType: 'ball', hingeTarget }))
  const findings = await findingsOf([
    ...namedHinges.scene.entities, ...leaves,
    leafWith('Bad pivot', { hingeType: 'ball', hingePivot: [0, 0, 1e24] }),
    leafWith('Bad kind', { hingeType: 'rope' }),
    leafWith('World', { hingeType: 'ball', hingeTarget: null, hingeAxis: [0, 0, 0], hingeLimits: true, hingeMinAngle: 40, hingeMaxAngle: 10 }),
    leafWith('Named', { hingeType: 'ball', hingeTarget: 'waica:level-frame' }),
  ], true)
  expect(findings.map(({ ref }) => ref)).toEqual([
    ...Object.keys(cases).map((name) => `${name}:RigidBody.hingeTarget`), 'Bad pivot:RigidBody.hingePivot', 'Bad kind:RigidBody.hingeType',
  ])
})

it('validates balls declared by effective scene and prefab child overrides', async () => {
  const instance = { name: 'Gate', prefab: 'objects/gate', overrides: { RigidBody: { hingeType: 'ball', hingeTarget: null } } }
  const broken = {
    ...instance, name: 'Broken', overrides: { RigidBody: { hingeType: 'ball' } },
    childOverrides: { Frame: { Collider: { size: [0, 1, 1] } }, Latch: { RigidBody: { hingeType: 'ball', hingePivot: [0, null, 0] } } },
  }
  const findings = await findingsOf([instance, broken], true)
  expect(findings.map(({ ref }) => ref)).toEqual(['Broken:RigidBody.hingeTarget', 'Broken › Latch:RigidBody.hingePivot'])
})

it('reports target cycles in ball branches, including a cycle introduced by a prefab override', async () => {
  const findings = await findingsOf([
    leafWith('A', { hingeType: 'ball', hingeTarget: 'B' }),
    leafWith('B', { hingeTarget: 'A' }),
    leafWith('Old left', { hingeTarget: 'Old right' }),
    leafWith('Old right', { hingeTarget: 'Old left' }),
    { name: 'Gate', prefab: 'objects/gate', overrides: { RigidBody: { hingeType: 'ball', hingeTarget: 'Latch' } } },
  ], true)
  expect(findings.map(({ ref }) => ref)).toEqual([
    'A:RigidBody.hingeTarget', 'B:RigidBody.hingeTarget', 'Gate:RigidBody.hingeTarget', 'Gate › Latch:RigidBody.hingeTarget',
  ])
  for (const { message } of findings) expect(message).toContain('forms a cycle')
})

it('rejects a computed ball anchor outside the joint range but respects the leaf rotation', async () => {
  const anchor = { name: 'Frame', position: [0, -1.5e19, 0], components: [{ type: 'Collider' }] }
  const props = { hingeType: 'ball', hingeTarget: 'Frame', hingePivot: [0, 1.5e19, 0] }
  const findings = await findingsOf([anchor, leafWith('Outside', props), { ...leafWith('Inside', props), rotation: [0, 0, 180] }])
  expect(findings.map(({ ref }) => ref)).toEqual(['Outside:RigidBody.hingeTarget'])
  expect(findings[0]?.message).toContain('outside the Rapier joint range')
})

it('allows a heightmap that supplies a fixed Collider when its image loads', async () => {
  const ground = { name: 'Ground', components: [{ type: 'Model', props: { heightmap: 'src/art/ground.png', width: 10, length: 10, maxHeight: 1 } }] }
  expect(await findingsOf([ground, leafWith('Leaf', { hingeTarget: 'Ground' })])).toEqual([])
})

it('checks effective limits after both scene and child overrides change only one endpoint', async () => {
  const root = { name: 'Gate', prefab: 'objects/gate', overrides: { RigidBody: { hingeMaxAngle: -95 } }, childOverrides: { Latch: { RigidBody: { hingeMinAngle: 35 } } } }
  expect((await findingsOf([root], true)).map(({ ref }) => ref)).toEqual([
    'Gate:RigidBody.hingeMaxAngle', 'Gate › Latch:RigidBody.hingeMaxAngle',
  ])
})

it('checks pivot, axis, gains, reachable return angle and a leaf that cannot swing', async () => {
  const findings = await findingsOf([
    leafWith('Bad frame', { hingePivot: [0, 0, 1e200], hingeAxis: [0, 0, 0] }),
    leafWith('Bad gains', { hingeReturn: true, hingeDamping: -1, hingeStiffness: 'strong' }),
    leafWith('Outside', { hingeReturn: true, hingeLimits: true, hingeReturnAngle: 125 }),
    leafWith('Kinematic', { type: 'kinematic' }),
    leafWith('Locked', { lockRotations: true }),
    leafWith('Sensor', {}, [{ type: 'Collider', props: { sensor: true } }]),
    leafWith('No Collider', {}, []),
  ])
  expect(findings.map(({ ref }) => ref)).toEqual([
    'Bad frame:RigidBody.hingePivot', 'Bad frame:RigidBody.hingeAxis', 'Bad gains:RigidBody.hingeStiffness', 'Bad gains:RigidBody.hingeDamping',
    'Outside:RigidBody.hingeReturnAngle', 'Kinematic:RigidBody.hingeEnabled', 'Locked:RigidBody.hingeEnabled', 'Sensor:RigidBody.hingeEnabled', 'No Collider:RigidBody.hingeEnabled',
  ])
})
