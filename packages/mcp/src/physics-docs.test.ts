import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { defined } from '../../engine/src/test-support.js'

const root = path.resolve(import.meta.dirname, '../../..')
const text = (file: string): Promise<string> => readFile(path.join(root, file), 'utf8')

describe('the 3D simulation docs (issue #159 CA-25)', () => {
  it('records the decision in ADR 0028 with its measurements, seams and rejected alternatives', async () => {
    const adr = await text('docs/adr/0028-3d-scenes-simulate-with-rapier.md')

    expect(adr).toMatch(/^# 3D scenes simulate with Rapier/)
    for (const topic of [
      /rapier3d-deterministic-compat/,
      /0\.42 ms/,
      /dynamic `import\(\)`/,
      /pending asset/,
      /`RigidBody`/,
      /ADR 0016/,
      /KinematicCharacterController/,
      /2D is untouched/,
      /hand-rolled 3D solver/,
      /SIMD build/,
      /static import/,
    ]) {
      expect(adr, String(topic)).toMatch(topic)
    }
  })

  it('defines Collider, Rigid Body, Physics World, Simulation Block, Character Motor and Component Space in the glossary', async () => {
    const glossary = await text('CONTEXT.md')

    for (const term of ['Collider', 'Rigid Body', 'Physics World', 'Simulation Block', 'Character Motor', 'Component Space']) {
      expect(glossary, term).toMatch(new RegExp(`\\*\\*${term}\\*\\*:\\n[^\\n]+\\n_Avoid_: [^\\n]+`))
    }
  })

  it('documents each concern in the engine README and the migration of the space marker', async () => {
    const readme = await text('packages/engine/README.md')
    const scenes = readme.slice(readme.indexOf('## 3D scenes'))

    for (const bullet of ['Simulation', 'Collider', 'RigidBody', 'Contacts and sensors', 'Queries', 'Runtime Snapshot']) {
      expect(scenes, bullet).toContain(`- **${bullet}.**`)
    }
    // Anchored on the note's subject, not on the version placeholder the release renames (PR #164 finding 2).
    expect(readme).toMatch(/## Migrating to [^\n]*3D scenes[\s\S]*static space[\s\S]*component-space-mismatch/)
  })
})

describe('the docs of a Collider with the shape of a glb (issue #466)', () => {
  it('record the decision and its limits in ADR 0070, which ADR 0028 names', async () => {
    const adr = await text('docs/adr/0070-a-collider-takes-the-shape-of-its-model.md')

    for (const topic of [/`cylinder`/, /`mesh`/, /`hull`/, /`await game\.assets\.ready\(\)`/, /preload/, /surface, not a solid/, /order of the scene's entities/, /EXT_mesh_gpu_instancing/]) {
      expect(adr, String(topic)).toMatch(topic)
    }
    expect(await text('docs/adr/0028-3d-scenes-simulate-with-rapier.md')).toContain('0070-a-collider-takes-the-shape-of-its-model.md')
  })

  it('name the shapes, how a scene is ready and what a mesh has not, in the README and its 0.36.0 note', async () => {
    const readme = await text('packages/engine/README.md')
    const note = readme.slice(readme.indexOf('## Migrating to 0.36.0: cylinders'), readme.indexOf('## Migrating to 0.36.0: a kinematic body'))

    for (const section of [note, await bulletOf('Collider')]) {
      for (const said of [/cylinder/, /`(shape: ')?mesh/, /`(shape: ')?hull/, /game\.assets\.ready\(\)/, /game\.assets\.preload\(\[/, /surface with no inside/, /centre already past a face has no assured way out/, /`invalid-collider-param`/]) {
        expect(section, String(said)).toMatch(said)
      }
    }
    expect(await bulletOf('Runtime Snapshot')).toMatch(/`noBody`/)
    expect(await text('packages/mcp/README.md')).toMatch(/`mesh` beside a `RigidBody`/)
  })
})

describe('the docs of a Collider of several shapes (issue #472)', () => {
  it('record the decision and its limits in ADR 0072, which ADR 0028 names, and what ADR 0070 changes in ADR 0069', async () => {
    const adr = await text('docs/adr/0072-a-collider-has-several-shapes.md')

    for (const topic of [/`shapes`/, /`rotation`/, /by their volume/, /once per step/, /walks with its Collider's own shape alone/, /Navigation Grid measures the walker by it/, /never sheared/, /counts twice/]) {
      expect(adr, String(topic)).toMatch(topic)
    }
    expect(await text('docs/adr/0028-3d-scenes-simulate-with-rapier.md')).toContain('0072-a-collider-has-several-shapes.md')
    expect(await text('docs/adr/0069-an-idle-kinematic-body-gets-out-of-a-wall.md')).toMatch(/Amended by \[ADR 0070\]/)
  })

  it('name `shapes` and what a walker does with them, in the README, its 0.36.0 note and the glossary', async () => {
    const readme = await text('packages/engine/README.md')
    const note = readme.slice(readme.indexOf('## Migrating to 0.36.0: several collision shapes'), readme.indexOf('## Migrating to 0.36.0: cylinders'))

    for (const section of [note, await bulletOf('Collider')]) {
      for (const said of [/`shapes`/, /`rotation`/, /kinematic body walks with the Collider's own shape alone/, /shapes\[1\]/]) expect(section, String(said)).toMatch(said)
    }
    expect(note).toMatch(/Navigation Grid measures the walker by it/)
    expect(await bulletOf('Navigation')).toMatch(/measured by its Collider's own shape alone/)
    expect(await text('CONTEXT.md')).toMatch(/\*\*Collider\*\*:\n[^\n]*`shapes`[^\n]*one body/)
  })

  it('say in both READMEs when the snapshot lists a Collider with `noBody`', async () => {
    for (const section of [await bulletOf('Runtime Snapshot'), await text('packages/mcp/README.md')]) {
      expect(section).toMatch(/`noBody`, only when.{0,80}`mesh` or a `hull`/)
      expect(section).toMatch(/refused for its params/)
    }
  })
})

/** One bullet of the README's 3D scenes section, by its bold lead. */
async function bulletOf(name: string): Promise<string> {
  const readme = await text('packages/engine/README.md')
  const scenes = readme.slice(readme.indexOf('## 3D scenes'))
  const start = scenes.indexOf(`- **${name}.**`)
  return scenes.slice(start, scenes.indexOf('\n', start))
}

describe('the 3D simulation docs after the review (PR #164 findings 3, 4 and the layer 1 rule)', () => {
  it('states the capsule radius scaling, every invalid-collider-param, grounded, the sensor default and the 2D behaviors', async () => {
    const readme = await text('packages/engine/README.md')
    const scenes = readme.slice(readme.indexOf('## 3D scenes'))

    expect(await bulletOf('Collider')).toMatch(/sphere.{0,40}largest axis/)
    expect(await bulletOf('Collider')).toMatch(/capsule.{0,40}larger of x and z/)
    expect(await bulletOf('Collider')).toMatch(/twice its radius/)
    expect(await bulletOf('Collider')).toMatch(/friction or restitution outside 0 to 1/)
    expect(await bulletOf('Collider')).toMatch(/offset/)
    expect(await bulletOf('RigidBody')).not.toMatch(/`applyImpulse` and `grounded` are its public API/)
    expect(await bulletOf('RigidBody')).toMatch(/invalid-rigid-body-param/)
    expect(await bulletOf('Contacts and sensors')).toMatch(/default mask.{0,80}fixed/)
    expect(await bulletOf('Contacts and sensors')).toMatch(/kinematic/)
    const intro = scenes.slice(0, scenes.indexOf('```json'))
    const migration = defined(readme.split('\n').find((line) => line.startsWith('- **Components declare their space on the class')))
    for (const sentence of [intro, migration]) {
      for (const marked of ['`DamagePuff`', '`DustPuffs`', '`DustTrail`', '`SwingSparks`']) expect(sentence, marked).toContain(marked)
      for (const neutral of ['`Collectible`', '`SceneTransition`', '`OutOfBounds`', '`Respawnable`']) expect(sentence, neutral).not.toContain(neutral)
    }
  })
})
