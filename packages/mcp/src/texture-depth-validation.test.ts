// A texture that is a PNG of 16 bits per channel. Whether a texture is there at all: texture-reference-validation.test.ts.
import { afterEach, beforeAll, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

// The package sources compile once, outside any test's own timeout.
beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

const sprite = (texture: string): string =>
  JSON.stringify({ waicaPrefab: 1, type: 'object', components: [{ type: 'Sprite', props: { texture } }] })

/** The start of a PNG, up to its bits per channel. */
const pngOf = (bits: number): Uint8Array =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, bits, 2, 0, 0, 0])

it('warns of a PNG of 16 bits per channel wherever a texture is authored, and of no other image', async () => {
  const scene = {
    waicaScene: 3,
    render: { space: '3d', lighting: { sky: { image: 'src/art/deep.png' }, environment: { image: 'src/art/plain.png' } } },
    camera: { kind: 'perspective', position: [0, 0, 10], target: [0, 0, 0], fov: 60 },
    entities: [],
  }
  const project = await makeProject({
    'src/art/deep.png': pngOf(16),
    'src/art/plain.png': pngOf(8),
    'src/art/unused.png': pngOf(16),
    'public/img/deep.png': pngOf(16),
    'src/objects/a.object.json': sprite('/img/deep.png'),
    'src/objects/b.object.json': sprite('src/art/plain.png'),
    'src/scenes/main.scene.json': JSON.stringify(scene),
  })
  roots.push(project)

  const { findings } = await validateProject(project)
  const found = findings.filter(({ code }) => code === 'texture-16-bit' || code === 'missing-texture')
  expect(found.map(({ severity, ref }) => [severity, ref]).sort()).toEqual([
    ['warning', 'Sprite.texture'],
    ['warning', 'render.lighting.sky.image'],
  ])
  expect(found[0]?.message).toContain('save it with 8')
})
