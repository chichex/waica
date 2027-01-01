import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { columnsPng, rgbPng } from './runtime-e2e-png.mjs'
import { model, propsOf } from './runtime-e2e-shadows-fixtures.mjs'

export const HILL_POINTS = { hidden: [-3.4, 0.8, 0], shadow: [0.4, 3, 2.5], control: [0.4, 3, -1.5], cast: [5.4, -0.02, -2.5] }
const HILL_PNG = 'src/art/shadow-hill.png'
const PAINT_PNG = 'src/art/hill-paint.png'
const ALBEDOS = [[148, 210, 90], [240, 138, 90], [190, 150, 105], [158, 190, 245]]
const TEXTURE = ALBEDOS.map((_, index) => `src/art/hill-layer-${index}.png`)

export const PAINT_POINTS = { ...HILL_POINTS, painted: [0.4, 3, -3.5], base: [0.4, 3, 3.5], mixed: [0.4, 3, 0] }

/** A ridge between the camera and the marker, with a flat crest to receive a shadow. */
export function heightmapScene() {
  return {
    waicaScene: 3,
    render: { space: '3d', shadows: { quality: 'medium' }, lighting: { ambient: { intensity: 0.3 } } },
    camera: { kind: 'perspective', position: [11, 6, 0], target: [0, 1, 0], fov: 55 },
    entities: [
      { name: 'Diagnostics', components: [{ type: 'ShadowDiagnostics' }] },
      model('Plain', [0, -0.02, 0], { shape: 'plane', size: 30, castShadows: false }),
      model('Hill', [0, 0, 0], { heightmap: HILL_PNG, width: 10, length: 12, maxHeight: 3, color: 0x90ad65 }),
      model('Hidden', HILL_POINTS.hidden, { shape: 'box', size: 1, color: 0xf020af, castShadows: false }),
      model('Caster', [-1.6, 4, 2.5], { shape: 'box', size: 1 }),
      { name: 'Light', components: [{ type: 'Sun', props: { intensity: 3, direction: [2, -1, 0] } }] },
    ],
  }
}

export function texturedHeightmapScene(materials = 2) {
  const scene = heightmapScene()
  const hill = propsOf(scene, 'Hill')
  delete hill.color
  Object.assign(hill, { matte: true, texture: TEXTURE[0], texturePeriod: 2 })
  if (materials > 1) hill.groundMaterials = {
    weightMap: PAINT_PNG,
    layers: TEXTURE.slice(1, materials).map((texture, index) => ({ texture, texturePeriod: 3 + index })),
  }
  return scene
}

export async function writePaintedHeightmapFixture(project) {
  await writeHeightmapFixture(project)
  const paint = rgbPng({ width: 2, height: 2 }, (_x, row) => [row === 0 ? 255 : 0, 0, 0])
  await writeFile(path.join(project, PAINT_PNG), paint)
  await Promise.all(ALBEDOS.map((color, index) => writeFile(path.join(project, TEXTURE[index]), columnsPng({ width: 2, height: 2 }, () => color))))
}

export async function writeHeightmapFixture(project) {
  const png = columnsPng({ width: 21, height: 17 }, (column) => {
    const level = Math.round(255 * Math.max(0, Math.min(1, (5 - Math.abs(column - 10)) / 3)))
    return [level, level, level]
  })
  await writeFile(path.join(project, HILL_PNG), png)
}
