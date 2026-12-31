import { symlink } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { GROUND_FIELDS, gray16, groundEntity, heightmapPng, pngChunk } from '../../engine/src/assets/test-heightmap.js'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

const roots: string[] = []
beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)
afterEach(async () => cleanup(...roots.splice(0)))

const SCENE = 'src/scenes/main.scene.json'
const scene = (entities: unknown[], space = '3d') => JSON.stringify({ waicaScene: 3, render: { space }, entities })
const prefab = (components: unknown[], children: unknown[] = []) => JSON.stringify({ waicaPrefab: 1, type: 'object', components, children })
const model = (props: object) => ({ type: 'Model', props })
const reasons = async (project: string) => (await validateProject(project)).findings.filter(({ code }) => code.includes('heightmap'))

async function projectWith(files: Record<string, string | Uint8Array>) {
  const project = await makeProject({ 'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'third-person' }), ...files })
  roots.push(project)
  return project
}

it('accepts bundled and served static PNGs, including a 513-sample axis, RGB and palette', async () => {
  const project = await projectWith({
    [SCENE]: scene([
      groundEntity('Bundled'), groundEntity('Served', { heightmap: '/served.png' }),
      groundEntity('Palette', { heightmap: './palette.png' }), groundEntity('RGB', { heightmap: '/rgb.png' }),
    ]),
    [GROUND_FIELDS.heightmap]: await gray16([[0, 65535], [1, 65535]]),
    'public/served.png': await heightmapPng({ width: 513, height: 2 }),
    'public/palette.png': await heightmapPng({ width: 2, height: 2, color: 3, chunks: [pngChunk('PLTE', Uint8Array.of(0, 0, 0))] }),
    'public/rgb.png': await heightmapPng({ width: 2, height: 2, color: 2, scanlines: new Uint8Array(14) }),
  })
  expect(await reasons(project)).toEqual([])
})

it('reports missing, malformed, animated and oversized images and refuses an outgoing symlink', async () => {
  const cases = ['missing', 'wide', 'high', 'short', 'thin', 'corrupt', 'not-png', 'animated', 'linked']
  const png = await heightmapPng({ width: 2, height: 2 })
  const outside = await projectWith({ 'outside.png': png })
  const project = await projectWith({
    [SCENE]: scene(cases.map((name) => groundEntity(name, { heightmap: `/${name}.png` }))),
    'public/wide.png': await heightmapPng({ width: 514, height: 2 }),
    'public/high.png': await heightmapPng({ width: 2, height: 514 }),
    'public/short.png': await heightmapPng({ width: 2, height: 1 }),
    'public/thin.png': await heightmapPng({ width: 1, height: 2 }),
    'public/corrupt.png': png.subarray(0, 35),
    'public/not-png.png': 'GIF89a',
    'public/animated.png': await heightmapPng({ width: 2, height: 2, chunks: [pngChunk('acTL', new Uint8Array(8))] }),
  })
  await symlink(path.join(outside, 'outside.png'), path.join(project, 'public/linked.png'), 'file')
  const report = await reasons(project)
  expect(report.map(({ code, ref }) => [code, ref])).toEqual(cases.map((name) => ['invalid-heightmap-image', name]))
  expect(report.find(({ ref }) => ref === 'linked')?.message).not.toContain(outside)
})

it('checks prefab ground space at the scene instance, not against the archetype', async () => {
  const authored = model(GROUND_FIELDS)
  const instance = { name: 'Ground', prefab: 'objects/hill' }
  const project = await projectWith({
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'platformer' }),
    'src/objects/hill.object.json': prefab([authored], [{ name: 'Ridge', components: [authored] }]),
    [GROUND_FIELDS.heightmap]: await heightmapPng({ width: 2, height: 2 }),
    [SCENE]: scene([instance]),
    'src/scenes/flat.scene.json': scene([instance], '2d'),
  })
  const { findings } = await validateProject(project)
  expect(findings.filter(({ code }) => code.includes('heightmap')).map(({ file }) => file)).toEqual(['src/scenes/flat.scene.json'])
  const mismatches = findings.filter(({ code }) => code === 'component-space-mismatch')
  expect(mismatches.map(({ file }) => file)).toEqual(['src/scenes/flat.scene.json', 'src/scenes/flat.scene.json'])
  expect(mismatches[1]?.message).toContain('prefab child "Ridge"')
})

it('validates merged overrides, placement, exclusivity and effective physics in either order', async () => {
  const authored = model(GROUND_FIELDS)
  const project = await projectWith({
    [GROUND_FIELDS.heightmap]: await heightmapPng({ width: 2, height: 2 }),
    'src/objects/hill.object.json': prefab([authored], [{ name: 'Ridge', components: [authored] }]),
    'src/objects/old.object.json': prefab([model({ src: 'src/art/old.glb' })]),
    [SCENE]: scene([
      { name: 'Wide', prefab: 'objects/hill', overrides: { Model: { width: 50 } } },
      { name: 'Narrow', prefab: 'objects/hill', overrides: { Model: { width: 0 } }, childOverrides: { Ridge: { Model: { texturePeriod: 0 } } } },
      { name: 'Old', prefab: 'objects/old', overrides: { Model: GROUND_FIELDS } },
      { ...groundEntity('Transform'), rotation: [0, 0, 0], scale: [1, 1, 1] },
      { name: 'Before', components: [{ type: 'Collider' }, authored] }, { name: 'After', components: [authored, { type: 'RigidBody' }] },
      { name: 'Duplicate', components: [authored, authored] },
      groundEntity('Outside', { heightmap: 'https://example.test/hill.png?secret' }),
    ]),
    'src/scenes/flat.scene.json': scene([groundEntity('Flat')], '2d'),
  })
  const report = await reasons(project)
  expect(report.map(({ ref }) => ref).sort()).toEqual(['After', 'Before', 'Duplicate', 'Flat', 'Narrow', 'Narrow › Ridge', 'Old', 'Outside', 'Transform', 'Transform'])
  expect(report.find(({ ref }) => ref === 'Old')?.message).toContain('excludes src')
  expect(report.find(({ ref }) => ref === 'Flat')?.message).toContain('3D scene')
  expect(JSON.stringify(report)).not.toContain('secret')
})
