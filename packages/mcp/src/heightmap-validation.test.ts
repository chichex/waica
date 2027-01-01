import { symlink } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { GROUND_FIELDS, gray16, groundEntity, heightmapPng, pngChunk, weightPng } from '../../engine/src/assets/test-heightmap.js'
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

it.each([false, true])('accepts one RGB map shared by two- and four-material grounds (reversed: %s)', async (reverse) => {
  const layers = [{ texture: 'rock.png', texturePeriod: 2 }, { color: 2 }, { color: 3 }]
  const entities = [
    { name: 'Painted', prefab: 'objects/hill', overrides: { Model: { groundMaterials: { weightMap: '/paint.png', layers } } } },
    groundEntity('Shared', { groundMaterials: { weightMap: './paint.png', layers: layers.slice(0, 1) } }),
  ]
  const project = await projectWith({
    [SCENE]: scene(reverse ? entities.reverse() : entities),
    'src/objects/hill.object.json': prefab([model({ ...GROUND_FIELDS, groundMaterials: { layers: [{ color: '#ffffff', rule: { heightAbove: 1 } }] } })]),
    [GROUND_FIELDS.heightmap]: await heightmapPng({ width: 2, height: 2 }),
    'public/paint.png': await weightPng({ depth: 16 }),
    'public/rock.png': await weightPng(),
  })
  const { findings } = await validateProject(project)
  expect(findings.filter(({ code }) => /heightmap|weight-map|missing-texture|unknown-param/.test(code))).toEqual([])
})

it('validates scene-only substitutions of inherited terrain materials', async () => {
  const colored = { ...GROUND_FIELDS, color: 0x123456, groundMaterials: { layers: [{ color: 7, rule: { heightAbove: 0 } }] } }
  const textured = { ...GROUND_FIELDS, texture: '/rock.png' }
  const instance = (name: string, prefab: string, props: object) => ({ name, prefab: `objects/${prefab}`, overrides: { Model: props } })
  const project = await projectWith({
    [GROUND_FIELDS.heightmap]: await heightmapPng({ width: 2, height: 2 }),
    'public/rock.png': await weightPng(),
    'src/objects/colored.object.json': prefab([model(colored)]),
    'src/objects/textured.object.json': prefab([model(textured)]),
    [SCENE]: scene([
      instance('New texture', 'colored', { texture: '/rock.png', groundMaterials: { layers: [] } }),
      instance('New color', 'textured', { color: 0x654321 }),
      instance('Empty texture', 'colored', { texture: '' }),
      instance('Both alternatives', 'colored', { color: 5, texture: '/rock.png' }),
      groundEntity('Written empty group', { groundMaterials: { layers: [] } }),
    ]),
  })
  const { findings } = await validateProject(project)
  expect(findings.filter(({ code }) => /heightmap|weight-map|missing-texture/.test(code)).map(({ ref, message }) => [ref, message])).toEqual([
    ['Both alternatives', 'Ground on "Both alternatives": use either color or texture, not both.'],
    ['Written empty group', 'Ground on "Written empty group": groundMaterials.layers must contain one to three additional layers.'],
  ])
})

it('reports misplaced groups, mixed sources, invalid image paths and missing layer textures', async () => {
  const painted = (weightMap: string) => ({ groundMaterials: { weightMap, layers: [{ color: 0 }] } })
  const project = await projectWith({
    [SCENE]: scene([
      { name: 'Primitive', components: [model(painted('signed.png?secret'))] },
      groundEntity('Mixed', { groundMaterials: { weightMap: '/paint.png', layers: [{ color: 0, rule: { slopeAbove: 5 } }] } }),
      groundEntity('Outside', painted('https://example.test/paint.png?secret')),
      groundEntity('Missing', painted('/absent.png')),
      groundEntity('Texture', { groundMaterials: { layers: [{ texture: 'missing.png', rule: { slopeAbove: 20 } }] } }),
    ]),
    [GROUND_FIELDS.heightmap]: await heightmapPng({ width: 2, height: 2 }),
  })
  const { findings } = await validateProject(project)
  expect(findings).toEqual(expect.arrayContaining([
    expect.objectContaining({ ref: 'Primitive', code: 'invalid-heightmap-param' }),
    expect.objectContaining({ ref: 'Mixed', code: 'invalid-heightmap-param' }),
    expect.objectContaining({ ref: 'Outside', code: 'invalid-heightmap-param' }),
    expect.objectContaining({ ref: 'Missing', code: 'invalid-weight-map-image' }),
    expect.objectContaining({ ref: 'Model.groundMaterials.layers[0].texture', code: 'missing-texture' }),
  ]))
  expect(findings.find(({ ref }) => ref === 'Primitive')?.message).toContain('requires a Model with a heightmap')
  expect(findings.find(({ ref }) => ref === 'Mixed')?.message).toContain('use only one source')
  expect(JSON.stringify(findings)).not.toContain('secret')
})

it('reports the encoded layer texture warning before a rejected weight map', async () => {
  const groundMaterials = { weightMap: '/wrong.png', layers: [{ texture: '/hill%231.png' }] }
  const project = await projectWith({
    [SCENE]: scene([groundEntity('Ground', { groundMaterials })]),
    [GROUND_FIELDS.heightmap]: await heightmapPng({ width: 2, height: 2 }),
    'public/hill#1.png': await gray16([[0, 65535], [0, 65535]]),
    'public/wrong.png': new Uint8Array(32),
  })
  const { findings } = await validateProject(project)
  expect(findings.filter(({ code }) => /texture|weight-map/.test(code)).map(({ message }) => message)).toEqual([
    'Ground on "Ground" param "Model.groundMaterials.layers[0].texture" is "/hill%231.png", a PNG of 16 bits per channel, which a browser may draw black or white on WebGPU: save it with 8.',
    'Ground on "Ground": "/wrong.png": expected a PNG image',
  ])
})

it.each([2, 8])('tells authors to re-export indexed %i-bit weight maps', async (depth) => {
  const project = await projectWith({
    [SCENE]: scene([groundEntity('Painted', { groundMaterials: { weightMap: '/indexed.png', layers: [{ color: 0 }] } })]),
    [GROUND_FIELDS.heightmap]: await heightmapPng({ width: 2, height: 2 }),
    'public/indexed.png': await heightmapPng({ width: 2, height: 2, depth, color: 3, chunks: [pngChunk('PLTE', Uint8Array.of(0, 0, 0))], scanlines: new Uint8Array(depth === 2 ? 4 : 6) }),
  })
  const { findings } = await validateProject(project)
  expect(findings.find(({ code }) => code === 'invalid-weight-map-image')?.message).toContain('export a non-indexed RGB or RGBA PNG')
})
