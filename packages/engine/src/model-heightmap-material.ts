import { color, float, max, mix, normalGeometry, positionLocal, smoothstep, texture, vec2 } from 'three/tsl'
import type { MeshLambertNodeMaterial, MeshStandardNodeMaterial, Node, Texture } from 'three/webgpu'
import type { GroundLayerFields, GroundRule } from './ground-material-fields.js'
import type { HeightmapFields } from './heightmap-fields.js'

export type HeightmapMaterial = MeshStandardNodeMaterial | MeshLambertNodeMaterial

type GroundSize = Pick<HeightmapFields, 'width' | 'length'>

export function groundTextureUv(size: GroundSize, period: number) {
  return vec2(positionLocal.x.add(size.width / 2), float(size.length / 2).sub(positionLocal.z)).div(period)
}

export function groundWeightUv(size: GroundSize) {
  // DataTexture does not flip rows on upload. Its top row is at low V, i.e. -Z.
  return positionLocal.xz.div(vec2(size.width, size.length)).add(0.5)
}

function albedo(layer: GroundLayerFields, size: GroundSize, map: Texture | null | undefined) {
  return map ? texture(map, groundTextureUv(size, layer.texturePeriod)).rgb : color(layer.color).rgb
}

type Albedo = ReturnType<typeof albedo>

function paintedAlbedo(base: Albedo, layers: Albedo[], sample: Node<'vec4'>) {
  const channels = [sample.r, sample.g, sample.b]
  let total: Node<'float'> = float(0)
  let overlay = base.mul(0)
  for (const [index, layer] of layers.entries()) {
    const weight = channels[index]
    if (!weight) break
    total = total.add(weight)
    overlay = overlay.add(layer.mul(weight))
  }
  return base.mul(max(0, float(1).sub(total))).add(overlay).div(max(1, total))
}

function ruleWeight(rule: GroundRule) {
  if ('heightAbove' in rule) return smoothstep(rule.heightAbove, rule.heightAbove + 1, positionLocal.y)
  const slope = normalGeometry.toVarying().normalize().y.clamp(-1, 1).acos().mul(180 / Math.PI)
  return smoothstep(rule.slopeAbove, rule.slopeAbove + 5, slope)
}

interface GroundTextures {
  extra: readonly (Texture | null)[]
  painted: Texture | null
}

/** Override only albedo, leaving each node material's lighting, environment, shadow and fog paths alone. */
export function blendGround(material: HeightmapMaterial, fields: HeightmapFields, textures: GroundTextures): void {
  const group = fields.groundMaterials
  if (!group) return
  const base = albedo(fields, fields, material.map)
  if (group.source === 'map') {
    if (!textures.painted) return
    const layers = group.layers.map((layer, index) => albedo(layer, fields, textures.extra[index]))
    material.colorNode = paintedAlbedo(base, layers, texture(textures.painted, groundWeightUv(fields)))
  } else {
    material.colorNode = group.layers.reduce((below, layer, index) => mix(below, albedo(layer, fields, textures.extra[index]), ruleWeight(layer.rule)), base)
  }
  // Its node paints and moves nothing, so the shadow of the ground can stand still (ADR 0090).
  material.userData.waicaStillShadow = true
  material.needsUpdate = true
}
