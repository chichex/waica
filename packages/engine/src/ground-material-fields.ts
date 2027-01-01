export type GroundRule = { heightAbove: number } | { slopeAbove: number }

type GroundLayer = ({ color: number | string; texture?: never } | { texture: string; color?: never }) & { texturePeriod?: number }

/** Up to three layers over the existing ground material, painted or placed by rules. */
export type GroundMaterials =
  | { weightMap: string; layers: readonly (GroundLayer & { rule?: never })[] }
  | { weightMap?: never; layers: readonly (GroundLayer & { rule: GroundRule })[] }

export interface GroundLayerFields {
  color: number
  texture: string
  texturePeriod: number
}

export type GroundMaterialFields =
  | { source: 'map'; weightMap: string; layers: GroundLayerFields[] }
  | { source: 'rules'; layers: (GroundLayerFields & { rule: GroundRule })[] }

export const MAX_GROUND_DIMENSION = 1_000_000

function record(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  return Object.fromEntries(Object.entries(value))
}

export function inGroundRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max
}

function periodFits(period: unknown, { width, length }: GroundSize): period is number {
  if (typeof period !== 'number' || !Number.isFinite(period) || period <= 0) return false
  return [width, length].every((side) => inGroundRange(side / period, 0.000001, 1_000_000))
}

function groundColor(value: unknown): number | null {
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return Number.parseInt(value.slice(1), 16)
  return inGroundRange(value, 0, 0xffffff) && Number.isInteger(value) ? value : null
}

type GroundSize = { width: number; length: number }

type LayerField = 'color' | 'texture' | 'texturePeriod'
export type GroundMaterialField = 'layers' | 'weightMap' | `layers.${number}` | `layers.${number}.${LayerField | 'rule'}`

const issue = <Field extends string>(field: Field, message: string) => ({ field, message })

export function readGroundLayer(props: object, size: GroundSize, base: boolean): GroundLayerFields | { field: LayerField; message: string } {
  const authored = record(props) ?? {}
  const color = groundColor(defaulted(authored.color, 0xffffff))
  const texture = defaulted(authored.texture, '')
  const texturePeriod = defaulted(authored.texturePeriod, 1)
  if (color === null) return issue('color', 'color must be #rrggbb or a 0xrrggbb integer')
  if (!isGroundTexture(texture)) return issue('texture', 'texture must be a texture reference or empty')
  if (texture && Object.hasOwn(authored, 'color')) return issue('texture', 'use either color or texture, not both')
  if (!base && !texture && !Object.hasOwn(authored, 'color')) return issue('color', 'write a color or texture')
  if (!periodFits(texturePeriod, size)) return issue('texturePeriod', 'texturePeriod must be positive and keep the repeated UVs representable')
  return { color, texture, texturePeriod }
}

function isGroundTexture(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || value.trim().length > 0)
}

const defaulted = (value: unknown, fallback: number | string): unknown => value === undefined ? fallback : value

function readRule(value: unknown): GroundRule | null {
  const rule = record(value)
  if (!rule || Object.keys(rule).length !== 1) return null
  if (inGroundRange(rule.heightAbove, 0, MAX_GROUND_DIMENSION)) return { heightAbove: rule.heightAbove }
  if (inGroundRange(rule.slopeAbove, 0, 90)) return { slopeAbove: rule.slopeAbove }
  return null
}

export function readGroundMaterials(value: unknown, size: GroundSize, projectPath: (ref: string) => string | null): GroundMaterialFields | { field: GroundMaterialField; message: string } {
  const group = record(value)
  if (!group) return issue('layers', 'groundMaterials must be an object')
  const layers: unknown = group.layers
  if (!Array.isArray(layers) || layers.length < 1 || layers.length > 3) return issue('layers', 'groundMaterials.layers must contain one to three additional layers')
  const weightMap = group.weightMap
  if (Object.hasOwn(group, 'weightMap') && (typeof weightMap !== 'string' || !projectPath(weightMap))) return issue('weightMap', 'groundMaterials.weightMap must be a project PNG reference')
  const parsed = readLayers(layers, size, typeof weightMap === 'string')
  if ('message' in parsed) return parsed
  return typeof weightMap === 'string' ? { source: 'map', weightMap, layers: parsed.painted } : { source: 'rules', layers: parsed.ruled }
}

function readLayers(layers: unknown[], size: GroundSize, fromMap: boolean) {
  const painted: GroundLayerFields[] = []
  const ruled: (GroundLayerFields & { rule: GroundRule })[] = []
  for (const [index, value] of layers.entries()) {
    const prefix = `groundMaterials.layers[${index}]`
    const layer = record(value)
    if (!layer) return issue<GroundMaterialField>(`layers.${index}`, `${prefix} must be an object`)
    const material = readGroundLayer(layer, size, false)
    if ('message' in material) return issue<GroundMaterialField>(`layers.${index}.${material.field}`, `${prefix}: ${material.message}`)
    if (fromMap) {
      if (Object.hasOwn(layer, 'rule')) return issue('weightMap', 'groundMaterials has both a weightMap and rules; use only one source')
      painted.push(material)
    } else {
      const rule = readRule(layer.rule)
      if (!rule) return issue<GroundMaterialField>(`layers.${index}.rule`, `${prefix}.rule must be a single heightAbove (0 to ${MAX_GROUND_DIMENSION}) or slopeAbove (0 to 90 degrees) threshold when no weightMap is set`)
      ruled.push({ ...material, rule })
    }
  }
  return { painted, ruled }
}
