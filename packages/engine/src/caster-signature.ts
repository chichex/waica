// What a still shadow compares of what casts: every value that can change what a shadow map holds of it (ADR 0090).
import * as THREE from 'three/webgpu'
import { SWAYED_POSITION } from './model-wind.js'

/** The values something was last described with, in the order they were added. */
export class Signature {
  private readonly values: unknown[] = []
  private added = 0
  private changed = false

  add(value: unknown): void {
    if (this.added >= this.values.length || !Object.is(this.values[this.added], value)) {
      this.values[this.added] = value
      this.changed = true
    }
    this.added += 1
  }

  /** Whether what was added since the last call differs from what was added before it. */
  take(): boolean {
    const changed = this.changed || this.added !== this.values.length
    this.values.length = this.added
    this.added = 0
    this.changed = false
    return changed
  }
}

/** What can change inside a color, a vector, a matrix, a plane or a box. */
const PARTS = ['r', 'g', 'b', 'x', 'y', 'z', 'w', 'order', 'elements', 'normal', 'constant', 'min', 'max'] as const

function isNode(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'isNode' in value && value.isNode === true
}

const isTexture = (value: unknown): value is THREE.Texture => value instanceof THREE.Texture

/** Whether the GPU writes the texture, which no version tells. */
function isDrawnByTheGpu(value: unknown): boolean {
  if (!isTexture(value)) return false
  return ['isRenderTargetTexture', 'isFramebufferTexture', 'isDepthTexture', 'isStorageTexture'].some((flag) => Reflect.get(value, flag) === true)
}

function addTexture(signature: Signature, texture: THREE.Texture): void {
  const { version, source, offset, repeat, center, rotation, wrapS, wrapT, channel, flipY, matrixAutoUpdate } = texture
  for (const value of [version, source.version, rotation, wrapS, wrapT, channel, flipY, matrixAutoUpdate]) signature.add(value)
  for (const value of [offset, repeat, center, ...(matrixAutoUpdate ? [] : [texture.matrix])]) addValue(signature, value)
}

/** A value as it is now: what can change inside it is added with it. A node is only itself. */
export function addValue(signature: Signature, value: unknown): void {
  signature.add(value)
  if (isTexture(value)) {
    addTexture(signature, value)
    return
  }
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value
    signature.add(items.length)
    for (const item of items) addValue(signature, item)
    return
  }
  if (typeof value !== 'object' || value === null || isNode(value)) return
  for (const part of PARTS) if (part in value) addValue(signature, Reflect.get(value, part))
}

/**
 * Adds every property of a material. Returns whether a shadow of it can stand still: nothing of it is drawn by the GPU,
 * and it has no node, which may move its vertices, unless the game marked it with `userData.waicaStillShadow`. The mark
 * does not hold for the wind: its clones, matte views and shapes carry the mark of the material they come from.
 */
export function describeMaterial(signature: Signature, material: THREE.Material): boolean {
  let nodes = false
  let live = false
  for (const key in material) {
    // three adds its listeners when it first draws the material; of `userData`, only the mark matters.
    if (key === '_listeners' || key === 'userData') continue
    const value: unknown = Reflect.get(material, key)
    nodes = nodes || isNode(value)
    live = live || isDrawnByTheGpu(value)
    signature.add(key)
    addValue(signature, value)
  }
  const marked = material.userData.waicaStillShadow === true && Reflect.get(material, 'positionNode') !== SWAYED_POSITION
  signature.add(marked)
  return !live && (marked || !nodes)
}

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute

/** Whether a compute shader can write the attribute, which no version tells. */
function isStorage(attribute: Attribute): boolean {
  return 'isStorageBufferAttribute' in attribute || 'isStorageInstancedBufferAttribute' in attribute
}

/**
 * An attribute by its identity, its version and its count: `needsUpdate` is how an edit in place shows. Returns whether
 * it only changes where the signature can see it.
 */
export function addAttribute(signature: Signature, attribute: Attribute | null): boolean {
  signature.add(attribute)
  if (!attribute) return true
  signature.add(attribute instanceof THREE.InterleavedBufferAttribute ? attribute.data.version : attribute.version)
  signature.add(attribute.count)
  return !isStorage(attribute)
}

/** Adds what a geometry draws. Returns whether it only changes where the signature can see it. */
export function describeGeometry(signature: Signature, geometry: THREE.BufferGeometry): boolean {
  let fixed = Object.keys(geometry.morphAttributes).length === 0 && !geometry.indirect
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    signature.add(name)
    fixed = addAttribute(signature, attribute) && fixed
  }
  fixed = addAttribute(signature, geometry.index) && fixed
  const { drawRange, groups } = geometry
  for (const value of [drawRange.start, drawRange.count, groups.length]) signature.add(value)
  for (const { start, count, materialIndex } of groups) {
    for (const value of [start, count, materialIndex]) signature.add(value)
  }
  signature.add(geometry instanceof THREE.InstancedBufferGeometry ? geometry.instanceCount : null)
  return fixed
}
