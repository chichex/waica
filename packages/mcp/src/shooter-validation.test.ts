import type { PrefabJson, SceneComponentJson } from '@waica/engine'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { shooterFindings } from './shooter-validation.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject, type ProjectValidationReport } from './validation.js'

// Issue #347: a Shooter whose shots cannot fire, or in 2D cannot hurt,
// reaches the author before Play.

beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const HITBOX = { type: 'Hitbox', props: { layer: 'projectile', collidesWith: ['player'], width: 0.3, height: 0.3 } }
const PROJECTILE = { type: 'Projectile', props: { speed: 6 } }
const SPRITE = { type: 'Sprite', props: { width: 0.3, height: 0.3 } }
const shot = (components: PrefabJson['components']): PrefabJson => ({ waicaPrefab: 1, type: 'object', components })
const PREFABS = new Map<string, PrefabJson>([
  ['objects/cannonball', shot([SPRITE, PROJECTILE, HITBOX])],
  ['objects/pebble', shot([SPRITE, PROJECTILE])],
  ['objects/rock', shot([SPRITE, HITBOX])],
  ['objects/dud', shot([SPRITE, { type: 'Projectile', props: { speed: 0 } }, HITBOX])],
])
const SITE = { file: 'src/objects/turret.object.json', ref: 'objects/turret', space: '2d' as const }
const shooter = (projectile: string) => ({ type: 'Shooter', props: { projectile, range: 7 } })

const prefabOf = (components: unknown[]) => JSON.stringify({ waicaPrefab: 1, type: 'object', components })
const wiring = (result: ProjectValidationReport) =>
  result.findings
    .filter((finding) => finding.code === 'shooter-without-projectile' || finding.code === 'projectile-without-hitbox')
    .map(({ severity, code, file, ref }) => ({ severity, code, file, ref }))

describe('shooterFindings', () => {
  it('passes a shot with a Projectile and a Hitbox, and a Shooter that names a prefab that does not exist', () => {
    expect(shooterFindings([shooter('objects/cannonball')], SITE, PREFABS)).toEqual([])
    expect(shooterFindings([shooter('objects/missing')], SITE, PREFABS)).toEqual([])
    expect(shooterFindings([{ type: 'Solid' }], SITE, PREFABS)).toEqual([])
  })

  it('reports a Shooter with no projectile prefab, and a shot whose Projectile has no speed: neither ever fires', () => {
    const refs = (components: SceneComponentJson[]) => shooterFindings(components, SITE, PREFABS).map(({ code, message }) => ({ code, message }))
    for (const components of [[{ type: 'Shooter' }], [shooter('')]] satisfies SceneComponentJson[][]) {
      expect(refs(components)).toEqual([
        { code: 'shooter-without-projectile', message: 'Shooter on "objects/turret" has no projectile prefab, so it never fires. Set projectile to a prefab with a Projectile.' },
      ])
    }
    expect(refs([shooter('objects/dud')])).toEqual([
      { code: 'shooter-without-projectile', message: 'Shooter on "objects/turret" fires "objects/dud", whose Projectile has speed 0, so it never fires. Set its speed above 0.' },
    ])
  })

})

describe('shooterFindings on a shot that cannot do its job', () => {
  it('reports a shot without a Projectile: it never fires', () => {
    expect(shooterFindings([shooter('objects/rock')], SITE, PREFABS)).toEqual([
      {
        severity: 'warning',
        code: 'shooter-without-projectile',
        message: 'Shooter on "objects/turret" fires "objects/rock", which has no Projectile, so it never fires. Add a Projectile to "objects/rock".',
        file: SITE.file,
        ref: 'objects/turret:Shooter.projectile',
      },
    ])
  })

  it('reports a 2D shot without a Hitbox, and passes it in 3D, where the ray hurts', () => {
    expect(shooterFindings([shooter('objects/pebble')], SITE, PREFABS)).toEqual([
      {
        severity: 'warning',
        code: 'projectile-without-hitbox',
        message:
          'Shooter on "objects/turret" fires "objects/pebble", whose Projectile has no Hitbox: in 2D a shot stops at walls but hurts nothing. Add a Hitbox to "objects/pebble" whose collidesWith names what it should hurt.',
        file: SITE.file,
        ref: 'objects/turret:Shooter.projectile',
      },
    ])
    expect(shooterFindings([shooter('objects/pebble')], { ...SITE, space: '3d' }, PREFABS)).toEqual([])
  })
})

describe('Shooter wiring in validate_project', () => {
  it('reports a prefab once, an entity that brings its own Shooter or changes its projectile, and passes the plain instances', async () => {
    const project = await makeProject({
      'src/objects/pebble.object.json': prefabOf([SPRITE, PROJECTILE]),
      'src/objects/cannonball.object.json': prefabOf([SPRITE, PROJECTILE, HITBOX]),
      'src/objects/turret.object.json': prefabOf([{ type: 'Solid' }, shooter('objects/pebble')]),
      'src/objects/cannon.object.json': prefabOf([{ type: 'Solid' }, shooter('objects/cannonball')]),
      'src/scenes/main.scene.json': JSON.stringify({
        waicaScene: 3,
        entities: [
          { name: 'Turret-1', prefab: 'objects/turret', position: [2, 0] },
          { name: 'Turret-2', prefab: 'objects/turret', position: [4, 0] },
          { name: 'Cannon', prefab: 'objects/cannon', position: [6, 0], overrides: { Shooter: { projectile: 'objects/turret' } } },
          { name: 'Sling', position: [8, 0], components: [shooter('objects/pebble')] },
          { name: 'Mortar', prefab: 'objects/cannon', position: [10, 0], overrides: { Shooter: { range: 9 } } },
        ],
      }),
    })
    roots.push(project)
    expect(wiring(await validateProject(project))).toEqual([
      { severity: 'warning', code: 'projectile-without-hitbox', file: 'src/objects/turret.object.json', ref: 'objects/turret:Shooter.projectile' },
      { severity: 'warning', code: 'shooter-without-projectile', file: 'src/scenes/main.scene.json', ref: 'Cannon:Shooter.projectile' },
      { severity: 'warning', code: 'projectile-without-hitbox', file: 'src/scenes/main.scene.json', ref: 'Sling:Shooter.projectile' },
    ])
  })

  it('judges a 3D archetype’s prefab in 3D, where a shot needs no Hitbox', async () => {
    const project = await makeProject({
      'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'third-person' }),
      'src/objects/bolt.object.json': prefabOf([PROJECTILE]),
      'src/objects/crossbow.object.json': prefabOf([{ type: 'Collider' }, shooter('objects/bolt')]),
    })
    roots.push(project)
    expect(wiring(await validateProject(project))).toEqual([])
  })
})
