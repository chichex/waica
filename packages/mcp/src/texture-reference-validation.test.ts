import path from 'node:path'
import { readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createProject } from './create-project.js'
import { KNOWN_ARCHETYPES } from './known-archetypes.js'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, createAndValidateDemo, makeProject, tempDir } from './test-helpers.js'
import { validateProject, type ValidationFinding } from './validation.js'

// Same guard as param-reference-validation.test.ts: the package sources compile
// once, outside any test's own timeout.
beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

function prefab(components: unknown[]): string {
  return JSON.stringify({ waicaPrefab: 1, type: 'object', components })
}

function sprite(texture: unknown): string {
  return prefab([{ type: 'Sprite', props: { texture } }])
}

async function textureProject(files: Readonly<Record<string, string | Uint8Array>>): Promise<string> {
  const project = await makeProject({ 'src/art/Hero.png': PNG, ...files })
  roots.push(project)
  return project
}

async function textureFindings(project: string): Promise<ValidationFinding[]> {
  const { findings } = await validateProject(project)
  return findings.filter((finding) => finding.code === 'missing-texture')
}

it('accepts project art, stock art uris, public files, outside urls and an empty texture', async () => {
  const project = await textureProject({
    'public/img/logo.webp': PNG,
    'src/objects/a.object.json': sprite('src/art/Hero.png'),
    'src/objects/b.object.json': sprite('waica:coin'),
    'src/objects/c.object.json': sprite('https://example.com/a.png'),
    'src/objects/d.object.json': sprite('HTTP://example.com/a.png'),
    'src/objects/e.object.json': sprite('//cdn.example.com/a.png'),
    'src/objects/f.object.json': sprite('data:image/png;base64,iVBORw0KGgo='),
    'src/objects/g.object.json': sprite('/img/logo.webp'),
    'src/objects/h.object.json': sprite('img/logo.webp'),
    'src/objects/i.object.json': sprite(''),
    'src/objects/j.object.json': prefab([{ type: 'Sprite' }]),
  })

  expect(await textureFindings(project)).toEqual([])
})

it('reports an error for a missing file, a stock uri the archetype lacks and unreachable paths', async () => {
  const project = await textureProject({
    'src/art/deep/hero.png': PNG,
    'src/art/jump.ogg': PNG,
    'public/logo.png': PNG,
    'src/objects/a.object.json': sprite('src/art/nope.png'),
    'src/objects/b.object.json': sprite('waica:nope'),
    'src/objects/c.object.json': sprite('src/art/deep/hero.png'),
    'src/objects/d.object.json': sprite('src/art/jump.ogg'),
    'src/objects/e.object.json': sprite('public/logo.png'),
    'src/objects/f.object.json': sprite('blob:http://localhost/1234'),
  })

  const findings = await textureFindings(project)

  expect(findings.map(({ severity, file }) => [severity, file])).toEqual(
    ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ['error', `src/objects/${name}.object.json`]),
  )
  expect(findings[0]).toMatchObject({
    ref: 'Sprite.texture',
    message: 'Component "Sprite" param "texture" references missing texture "src/art/nope.png".',
  })
  expect(findings[4]?.message).toContain('files under public/ are served from the site root')
})

it('names the real file when only the letter case differs', async () => {
  const project = await textureProject({ 'src/objects/a.object.json': sprite('src/art/hero.png') })

  const findings = await textureFindings(project)

  expect(findings).toHaveLength(1)
  expect(findings[0]?.message).toContain('Paths are case-sensitive: did you mean "src/art/Hero.png"?')
})

it('checks tilesets, particle emitters, animated sprites and their extra sheets', async () => {
  const project = await textureProject({
    // The platformer registers no Tilemap; the top-down archetype does.
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'topdown' }),
    'src/tiles/ground.tile.json': prefab([{ type: 'Tilemap', props: { texture: 'src/art/tiles.png' } }]),
    'src/objects/fx.object.json': prefab([{ type: 'ParticleEmitter', props: { texture: 'src/art/spark.png' } }]),
    'src/objects/hero.object.json': prefab([
      {
        type: 'AnimatedSprite',
        props: {
          texture: 'src/art/idle.png',
          extraSheets: [{ texture: 'src/art/Hero.png' }, { texture: 'src/art/run.png' }],
        },
      },
    ]),
  })

  const refs = (await textureFindings(project)).map(({ file, ref }) => `${file} ${ref}`)

  expect(refs.sort()).toEqual([
    'src/objects/fx.object.json ParticleEmitter.texture',
    'src/objects/hero.object.json AnimatedSprite.extraSheets[1].texture',
    'src/objects/hero.object.json AnimatedSprite.texture',
    'src/tiles/ground.tile.json Tilemap.texture',
  ])
})

it('checks inline components and overrides in scenes, without repeating a prefab finding', async () => {
  const project = await textureProject({
    'src/objects/broken.object.json': sprite('src/art/nope.png'),
    'src/objects/hero.object.json': prefab([{ type: 'AnimatedSprite', props: { texture: 'src/art/Hero.png' } }]),
    'src/scenes/main.scene.json': JSON.stringify({
      waicaScene: 1,
      entities: [
        { name: 'inherits', prefab: 'objects/broken' },
        { name: 'moved', prefab: 'objects/broken', overrides: { Sprite: { width: 2 } } },
        { name: 'swapped', prefab: 'objects/broken', overrides: { Sprite: { texture: 'src/art/other.png' } } },
        { name: 'sheets', prefab: 'objects/hero', overrides: { AnimatedSprite: { extraSheets: [{ texture: 'x.png' }] } } },
        { name: 'inline', components: [{ type: 'Sprite', props: { texture: 'src/art/inline.png' } }] },
      ],
    }),
  })

  const found = (await textureFindings(project)).map(({ file, ref, message }) => `${file} ${ref} ${message.split('"')[5]}`)

  expect(found).toEqual([
    'src/objects/broken.object.json Sprite.texture src/art/nope.png',
    'src/scenes/main.scene.json Sprite.texture src/art/other.png',
    'src/scenes/main.scene.json AnimatedSprite.extraSheets[0].texture x.png',
    'src/scenes/main.scene.json Sprite.texture src/art/inline.png',
  ])
})

it('checks a model overridden by a scene instance, as it does a texture', async () => {
  const project = await textureProject({
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'third-person' }),
    'src/objects/crate.object.json': prefab([{ type: 'Model' }]),
    'src/scenes/main.scene.json': JSON.stringify({
      waicaScene: 1,
      render: { space: '3d' },
      entities: [{ name: 'crate', prefab: 'objects/crate', overrides: { Model: { src: 'src/art/nope.glb' } } }],
    }),
  })

  const { findings } = await validateProject(project)

  expect(findings.filter((finding) => finding.code === 'missing-model').map((finding) => finding.file)).toEqual([
    'src/scenes/main.scene.json',
  ])
})

it('checks a project component that declares a texture param', async () => {
  const project = await textureProject({
    'src/components/banner.ts': `
import { Component } from '@waica/engine'
export class Banner extends Component {
static componentName = 'Banner'
static params = { image: { kind: 'texture' } }
image = 'src/art/banner.png'
}
`,
    'src/objects/a.object.json': prefab([{ type: 'Banner' }]),
  })

  expect((await textureFindings(project)).map((finding) => finding.ref)).toEqual(['Banner.image'])
})

describe('shipped demos', () => {
  it.each(KNOWN_ARCHETYPES.map((archetype) => archetype.id))(
    'the %s demo created by create_project reports no missing texture',
    async (id) => {
      const { findings } = await createAndValidateDemo(id, roots)

      expect(findings.filter((finding) => finding.code === 'missing-texture')).toEqual([])
    },
  )

  it.each(KNOWN_ARCHETYPES.map((archetype) => archetype.id))(
    'a blank %s project reports no missing texture',
    async (id) => {
      const root = await tempDir()
      roots.push(root)
      const project = path.join(root, 'game')
      await createProject(project, 'blank', id)

      expect(await textureFindings(project)).toEqual([])
    },
  )

  const examples = fileURLToPath(new URL('../../../examples/', import.meta.url))

  it('the example projects report no missing texture', async () => {
    for (const name of await readdir(examples)) {
      expect(await textureFindings(path.join(examples, name)), name).toEqual([])
    }
  })
})
