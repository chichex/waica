// Matte (Lambert without environment reflections) drawing for 3D Models (issue #502).
import * as THREE from 'three/webgpu'
import { SWAYED_POSITION } from './model-wind.js'

export interface ModelMatteRead {
  readonly matte: boolean
  readonly problem: string | null
}

/** Only literal `true` enables matte mode; anything other than a boolean is reported as invalid. */
export function readModelMatte(value: unknown): ModelMatteRead {
  if (value === undefined || value === false) return { matte: false, problem: null }
  if (value === true) return { matte: true, problem: null }
  return { matte: false, problem: 'matte must be true or false' }
}

/** Lambert node material that never samples the scene environment or sky cubemap. */
export class MatteNodeMaterial extends THREE.MeshLambertNodeMaterial {
  override setupEnvironment(): null {
    return null
  }
}

export function createMatteHeightmapMaterial(color: number, map: THREE.Texture | null): THREE.MeshLambertNodeMaterial {
  const material = new MatteNodeMaterial({ color, map })
  material.envMap = null
  material.envMapIntensity = 0
  return material
}

const LIVE_FIELDS = [
  'color', 'map', 'alphaMap', 'alphaTest', 'transparent', 'opacity', 'side',
  'depthWrite', 'depthTest', 'vertexColors', 'normalMap', 'normalScale',
  'emissive', 'emissiveMap', 'emissiveIntensity', 'toneMapped', 'alphaToCoverage', 'blending',
  'aoMap', 'aoMapIntensity', 'flatShading', 'fog', 'wireframe', 'visible', 'shadowSide',
  'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits',
  // What a game says of the material in it, such as `waicaStillShadow` (ADR 0090), holds for its matte view.
  'userData',
] as const

const NODE_FIELDS = ['colorNode', 'opacityNode', 'alphaTestNode', 'normalNode', 'emissiveNode'] as const

/** A material that writes its whole fragment, or its whole output, has no lighting to make matte. */
function hasCustomFragment(material: THREE.Material): boolean {
  return ['fragmentNode', 'outputNode'].some((field) => Boolean(Reflect.get(material, field)))
}

function forwardLiveField(target: MatteNodeMaterial, source: THREE.Material, { field, fallback }: { field: string; fallback: unknown }): void {
  Object.defineProperty(target, field, {
    configurable: true,
    enumerable: true,
    get() {
      const value: unknown = Reflect.get(source, field)
      return value === undefined ? fallback : value
    },
    set(value: unknown) {
      if (field in source) Reflect.set(source, field, value)
    },
  })
}

/**
 * A live Lambert view over `source` with no environment reflections. Reads
 * color, textures, draw flags and compatible surface nodes directly from the
 * live source material so later edits stay visible. A material with its own
 * fragmentNode or outputNode keeps its output and is returned untouched.
 */
export function createMatteView(source: THREE.Material, sways: boolean): THREE.Material {
  if (hasCustomFragment(source)) return source
  const view = new MatteNodeMaterial()
  view.name = source.name
  view.envMap = null
  view.envNode = null
  view.envMapIntensity = 0
  for (const field of LIVE_FIELDS) {
    const fallback: unknown = Reflect.get(view, field)
    forwardLiveField(view, source, { field, fallback })
  }
  for (const field of NODE_FIELDS) {
    forwardLiveField(view, source, { field, fallback: null })
  }
  Object.defineProperty(view, 'positionNode', {
    configurable: true,
    enumerable: true,
    get() {
      const own: unknown = Reflect.get(source, 'positionNode')
      return own ?? (sways ? SWAYED_POSITION : null)
    },
    set(value: unknown) {
      if ('positionNode' in source) Reflect.set(source, 'positionNode', value)
    },
  })
  let ownVersion = 0
  Object.defineProperty(view, 'version', {
    configurable: true,
    enumerable: true,
    get() {
      return source.version + ownVersion
    },
    set(value: number) {
      ownVersion = Math.max(0, value - source.version)
    },
  })
  return view
}
