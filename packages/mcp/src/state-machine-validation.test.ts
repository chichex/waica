import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, makeProject, stubPackage } from './test-helpers.js'
import { validateProject } from './validation.js'

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

/** A character prefab whose `attack` state leaves on `clip:end`, with the given AnimatedSprite clips. */
async function projectWithAttack(clips: Record<string, unknown>): Promise<string> {
  const project = await makeProject({
    'src/characters/hero.character.json': JSON.stringify({
      waicaPrefab: 1,
      type: 'character',
      components: [
        { type: 'AnimatedSprite', props: { clips } },
        {
          type: 'StateMachine',
          props: {
            role: 'player',
            initial: 'idle',
            states: {
              idle: { transitions: [{ on: 'input:attack', to: 'attack' }] },
              attack: { transitions: [{ on: 'clip:end', to: 'idle' }] },
            },
          },
        },
        { type: 'PlatformerMotor' },
      ],
    }),
  })
  roots.push(project)
  return project
}

const codesOf = async (project: string, code: string) =>
  (await validateProject(project)).findings.filter((finding) => finding.code === code)

/**
 * The same `attack` state under a directional archetype: two facings, west
 * mirroring east, and the contract's `attack → idle` state fallback, as the
 * topdown and isometric manifests declare theirs (review of PR #167).
 */
async function directionalProjectWithAttack(clips: Record<string, unknown>): Promise<string> {
  const project = await projectWithAttack(clips)
  await stubPackage(project, '@waica/archetype-fixture', {
    manifest: `
module.exports.ARCHETYPE = {
  id: 'fixture', label: 'Fixture', scene: { waicaScene: 3, entities: [] },
  blankScene: { waicaScene: 3, entities: [] },
  registry: { components: {}, prefabs: {}, ui: {} }, palette: [], prefabs: {}, art: [],
  entityIcons: {}, actionLabels: {}, bundle: { roles: {} },
  animation: {
    directions: ['e', 'w'],
    fallbacks: { w: { dir: 'e', flip: true } },
    contract: { required: ['idle'], fallbacks: { attack: 'idle' } },
  },
}
`,
  })
  const pkgPath = path.join(project, 'package.json')
  const pkg = JSON.parse(await readFile(pkgPath, 'utf8')) as { dependencies: Record<string, string> }
  pkg.dependencies['@waica/archetype-fixture'] = '^9.0.0'
  await writeFile(pkgPath, JSON.stringify(pkg))
  await writeFile(path.join(project, 'src/game.json'), JSON.stringify({ waicaGame: 1, archetype: 'fixture' }))
  return project
}

describe('clip:end in validate_project (issue #166 CA-2)', () => {
  it('accepts clip:end as a trigger and warns when the state plays a clip that loops', async () => {
    const project = await projectWithAttack({
      idle: { frames: [0], fps: 1 },
      attack: { frames: [0, 1, 2, 3], fps: 8 },
    })

    const result = await validateProject(project)

    const looping = result.findings.filter((finding) => finding.code === 'clip-end-on-looping-clip')
    expect(looping).toHaveLength(1)
    expect(looping[0]).toMatchObject({ severity: 'warning', file: 'src/characters/hero.character.json', ref: 'characters/hero' })
    expect(looping[0]?.message).toMatch(/"attack".*clip:end.*loops/)
    expect(result.findings.filter((finding) => finding.code === 'missing-clip')).toHaveLength(0)
  })

  it('reports nothing for a clip:end edge on a non-looping clip', async () => {
    const project = await projectWithAttack({
      idle: { frames: [0], fps: 1 },
      attack: { frames: [0, 1, 2, 3], fps: 8, loop: false },
    })

    expect(await codesOf(project, 'clip-end-on-looping-clip')).toEqual([])
  })

  it('reports only missing-clip when the clip:end state has no clip at all', async () => {
    const project = await projectWithAttack({ idle: { frames: [0], fps: 1 } })

    expect(await codesOf(project, 'clip-end-on-looping-clip')).toEqual([])
    expect(await codesOf(project, 'missing-clip')).toHaveLength(1)
  })
})

describe('clip:end against a directional contract (review of PR #167)', () => {
  it('warns when the directional clips the state resolves to loop: attack-e plays for both facings and loops', async () => {
    const project = await directionalProjectWithAttack({
      'idle-e': { frames: [0], fps: 1 },
      'attack-e': { frames: [0, 1, 2, 3], fps: 8 },
    })

    const looping = await codesOf(project, 'clip-end-on-looping-clip')
    expect(looping).toHaveLength(1)
    expect(looping[0]?.message).toMatch(/"attack".*clip:end.*"attack-e" loops/)
    expect(await codesOf(project, 'missing-clip')).toEqual([])
  })

  it('reports nothing when the directional one-shot does not loop', async () => {
    const project = await directionalProjectWithAttack({
      'idle-e': { frames: [0], fps: 1 },
      'attack-e': { frames: [0, 1, 2, 3], fps: 8, loop: false },
    })

    expect(await codesOf(project, 'clip-end-on-looping-clip')).toEqual([])
    expect(await codesOf(project, 'missing-clip')).toEqual([])
  })

  it('warns when the state has no clip of its own and the contract falls back to a looping one: attack → idle-e', async () => {
    const project = await directionalProjectWithAttack({ 'idle-e': { frames: [0], fps: 1 } })

    const looping = await codesOf(project, 'clip-end-on-looping-clip')
    expect(looping).toHaveLength(1)
    expect(looping[0]?.message).toMatch(/"attack".*clip:end.*"idle-e" loops/)
    expect(await codesOf(project, 'missing-clip')).toEqual([])
  })
})

describe('no-state-code and a role registered by reference (review of PR #169)', () => {
  /** A 3D scene whose Player runs the four character states in the given role. */
  const characterScene = (role: string): string =>
    JSON.stringify({
      waicaScene: 3,
      render: { space: '3d' },
      camera: { kind: 'perspective' },
      entities: [{ name: 'Player', components: [{ type: 'StateMachine', props: { role, initial: 'idle', states: { idle: {}, walk: {}, jump: {}, fall: {} } } }] }],
    })

  /**
   * validate_project loads @waica/behaviors to read its roles. Whichever of these
   * tests runs first pays that cold load: 3.2 to 4.7 s on CI, against Vitest's
   * 5 s default.
   */
  const COLD_BEHAVIORS_LOAD_MS = 20_000

  it('recognises the states of a @waica/behaviors role passed to defineRole, which the file never spells out', async () => {
    const project = await makeProject({
      'src/roles/character.ts': "import { defineRole } from '@waica/engine'\nimport { CHARACTER_ROLE } from '@waica/behaviors'\n\ndefineRole('character', CHARACTER_ROLE)\n",
      'src/scenes/main.scene.json': characterScene('character'),
    })
    roots.push(project)

    expect(await codesOf(project, 'no-state-code')).toEqual([])
  }, COLD_BEHAVIORS_LOAD_MS)

  it('still reports a role registered through an identifier @waica/behaviors does not export', async () => {
    const project = await makeProject({
      'src/roles/guard.ts': "import { defineRole } from '@waica/engine'\nimport { GUARD_ROLE } from './guard-definition'\n\ndefineRole('guard', GUARD_ROLE)\n",
      'src/scenes/main.scene.json': characterScene('guard'),
    })
    roots.push(project)

    expect((await codesOf(project, 'no-state-code')).map(({ ref }) => ref)).toEqual(['Player', 'Player', 'Player', 'Player'])
  }, COLD_BEHAVIORS_LOAD_MS)
})

describe('no-state-code and a role registered without state code (issue #338)', () => {
  const villagerScene = (role: string, states: Record<string, unknown>): string =>
    JSON.stringify({
      waicaScene: 3,
      entities: [{ name: 'Villager', components: [{ type: 'StateMachine', props: { role, initial: 'idle', states } }] }],
    })

  it('reports nothing for the states of the npc role\'s own graph', async () => {
    const project = await makeProject({ 'src/scenes/main.scene.json': villagerScene('npc', { idle: {} }) })
    roots.push(project)

    expect(await codesOf(project, 'no-state-code')).toEqual([])
  })

  it('still reports a state the author adds to it', async () => {
    const project = await makeProject({
      'src/scenes/main.scene.json': villagerScene('npc', { idle: { transitions: [{ on: 'timer:1', to: 'wave' }] }, wave: {} }),
    })
    roots.push(project)

    expect((await codesOf(project, 'no-state-code')).map(({ message }) => message)).toEqual([
      'State "wave" has no built-in code, project role registration or src/states/wave.ts.',
    ])
  })

  it('reports nothing when a project registers NPC_ROLE by reference under its own name', async () => {
    const project = await makeProject({
      'src/roles/signpost.ts': "import { defineRole } from '@waica/engine'\nimport { NPC_ROLE } from '@waica/behaviors'\n\ndefineRole('signpost', NPC_ROLE)\n",
      'src/scenes/main.scene.json': villagerScene('signpost', { idle: {} }),
    })
    roots.push(project)

    expect(await codesOf(project, 'no-state-code')).toEqual([])
  }, 20_000)
})
