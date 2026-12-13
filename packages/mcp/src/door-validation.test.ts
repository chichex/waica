import { ARCHETYPE as ISOMETRIC } from '@waica/archetype-isometric/manifest'
import { ARCHETYPE as PLATFORMER } from '@waica/archetype-platformer/manifest'
import { ARCHETYPE as THIRD_PERSON } from '@waica/archetype-third-person/manifest'
import { ARCHETYPE as TOPDOWN } from '@waica/archetype-topdown/manifest'
import type { ComponentClass } from '@waica/engine'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { doorFindings } from './door-validation.js'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ProjectValidationReport } from './validation.js'

// Issue #347: a Door with trigger:'interact' where nothing can interact with
// it reaches the author before Play.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const SITE = { file: 'src/objects/gate.object.json', ref: 'objects/gate', space: '2d' as const }
const WITH_INTERACTABLE = { id: 'topdown', components: TOPDOWN.registry.components }
const SOLID = { type: 'Solid', props: { width: 1, height: 0.6 } }
const INTERACTABLE = { type: 'Interactable', props: { line: 'Locked.' } }
const door = (props: Record<string, unknown> = { trigger: 'interact' }) => ({ type: 'Door', props })
const messages = (findings: ReadonlyArray<{ message: string }>) => findings.map(({ message }) => message)

const prefabOf = (components: unknown[]) => JSON.stringify({ waicaPrefab: 1, type: 'object', components })
const gameOf = (archetype: string) => JSON.stringify({ waicaGame: 1, archetype })
const codes = (result: ProjectValidationReport) =>
  result.findings.filter((finding) => finding.code === 'door-interact-never-opens').map(({ severity, file, ref }) => ({ severity, file, ref }))

describe('doorFindings', () => {
  it('passes a touch door and an interact door beside an Interactable where the players scan', () => {
    expect(doorFindings([SOLID, door({})], SITE, WITH_INTERACTABLE)).toEqual([])
    expect(doorFindings([SOLID, door({ trigger: 'touch' })], SITE, WITH_INTERACTABLE)).toEqual([])
    expect(doorFindings([SOLID, INTERACTABLE, door()], SITE, WITH_INTERACTABLE)).toEqual([])
  })

  it('asks for an Interactable beside an interact door that has none', () => {
    const findings = doorFindings([SOLID, door()], SITE, WITH_INTERACTABLE)
    expect(findings).toMatchObject([{ severity: 'warning', code: 'door-interact-never-opens', file: SITE.file, ref: 'objects/gate:Door.trigger' }])
    expect(messages(findings)).toEqual([
      'Door on "objects/gate" has trigger:"interact", but no sibling Interactable, so the interact scan never finds it and it never opens. Add an Interactable beside it, or set trigger to "touch".',
    ])
  })

  it('asks for touch in an archetype that registers no Interactable, whatever the door holds', () => {
    const archetype = { id: 'platformer', components: PLATFORMER.registry.components }
    for (const components of [[SOLID, door()], [SOLID, INTERACTABLE, door()]]) {
      expect(messages(doorFindings(components, SITE, archetype))).toEqual([
        'Door on "objects/gate" has trigger:"interact", but the "platformer" archetype has no Interactable and its player runs no interact scan, so it never opens. Set trigger to "touch".',
      ])
    }
  })

  it('asks for touch in 3D, even beside an Interactable', () => {
    const site = { ...SITE, space: '3d' as const }
    expect(messages(doorFindings([{ type: 'Collider' }, INTERACTABLE, door()], site, WITH_INTERACTABLE))).toEqual([
      'Door on "objects/gate" has trigger:"interact", but in 3D nothing runs the interact scan, so it never opens. Set trigger to "touch".',
    ])
  })

  it('reads the stock registries the way the rule assumes: only the top-down and isometric players scan, and only they register Interactable', () => {
    const registers = (components: Record<string, ComponentClass>) => Object.hasOwn(components, 'Interactable')
    expect(registers(TOPDOWN.registry.components)).toBe(true)
    expect(registers(ISOMETRIC.registry.components)).toBe(true)
    expect(registers(PLATFORMER.registry.components)).toBe(false)
    expect(registers(THIRD_PERSON.registry.components)).toBe(false)
  })
})

describe('door-interact-never-opens in validate_project', () => {
  it('reports a platformer prefab once, not again on its plain instances, and passes a touch door', async () => {
    const project = await makeProject({
      'src/objects/gate.object.json': prefabOf([SOLID, door()]),
      'src/objects/fence.object.json': prefabOf([SOLID, door({ key: 'keys' })]),
      'src/scenes/main.scene.json': JSON.stringify({
        waicaScene: 3,
        entities: [
          { name: 'Gate', prefab: 'objects/gate', position: [2, 0] },
          { name: 'Fence', prefab: 'objects/fence', position: [4, 0] },
        ],
      }),
    })
    roots.push(project)
    expect(codes(await validateProject(project))).toEqual([{ severity: 'warning', file: 'src/objects/gate.object.json', ref: 'objects/gate:Door.trigger' }])
  })

})

describe('door-interact-never-opens on a top-down scene entity', () => {
  it('checks an entity that brings its own Door or turns its prefab’s to interact', async () => {
    const project = await makeProject({
      'src/game.json': gameOf('topdown'),
      'src/objects/gate.object.json': prefabOf([SOLID, INTERACTABLE, door()]),
      'src/objects/fence.object.json': prefabOf([SOLID, door({})]),
      'src/scenes/main.scene.json': JSON.stringify({
        waicaScene: 3,
        entities: [
          { name: 'Gate', prefab: 'objects/gate', position: [2, 0] },
          { name: 'Wicket', position: [3, 0], components: [SOLID, door()] },
          { name: 'Fence', prefab: 'objects/fence', position: [4, 0], overrides: { Door: { trigger: 'interact' } } },
          { name: 'Hatch', position: [5, 0], components: [SOLID, INTERACTABLE, door()] },
        ],
      }),
    })
    roots.push(project)
    expect(codes(await validateProject(project))).toEqual([
      { severity: 'warning', file: 'src/scenes/main.scene.json', ref: 'Wicket:Door.trigger' },
      { severity: 'warning', file: 'src/scenes/main.scene.json', ref: 'Fence:Door.trigger' },
    ])
  })

})

describe('door-interact-never-opens in 3D', () => {
  it('reports a third-person door in its 3D scene', async () => {
    const project = await makeProject({
      'src/game.json': gameOf('third-person'),
      'src/scenes/main.scene.json': JSON.stringify({
        waicaScene: 3,
        render: { space: '3d' },
        camera: { kind: 'perspective' },
        entities: [
          { name: 'Gate', position: [0, 1, 6], components: [{ type: 'Collider' }, door({ trigger: 'interact', key: 'keys' })] },
          { name: 'Arch', position: [0, 1, 9], components: [{ type: 'Collider' }, door({ key: 'keys' })] },
        ],
      }),
    })
    roots.push(project)
    const result = await validateProject(project)
    expect(codes(result)).toEqual([{ severity: 'warning', file: 'src/scenes/main.scene.json', ref: 'Gate:Door.trigger' }])
    expect(result.findings.find((finding) => finding.code === 'door-interact-never-opens')?.message).toContain('in 3D nothing runs the interact scan')
  })
})
