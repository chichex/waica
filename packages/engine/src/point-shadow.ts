import * as THREE from 'three/webgpu'
import { float, Fn, PointShadowFilter, positionWorld, renderGroup, uniform } from 'three/tsl'
import type { ShadowFilter } from './scene-shadows.js'

/** Three's one-comparison reader of a cube shadow map, as its PointShadowNode declares it. */
type BasicPointComparator = (inputs: { depthTexture: THREE.Node; bd3D: THREE.Node; dp: THREE.Node }) => THREE.Node

// The bundled TSL namespace has the cube comparator; @types/three omits it from that namespace.
const { BasicPointShadowFilter } = THREE.TSL as typeof THREE.TSL & { BasicPointShadowFilter: BasicPointComparator }

export interface RangedPointShadow {
  /** What a material reads the shadow through. */
  readonly node: THREE.PointShadowNode
  /** Call before rendering, with the resolved finite, positive shadow range. */
  sync(maxDistance: number): void
  /** The owner must also notify the renderer's light node with light.dispose(). */
  dispose(): void
}

type PointFilterInputs = Parameters<typeof PointShadowFilter>[0] & Parameters<typeof BasicPointShadowFilter>[0]
type PointShadowFilterCallback = (inputs: PointFilterInputs) => THREE.Node

function installShadowHooks(
  shadow: THREE.PointLightShadow,
  node: THREE.PointShadowNode,
  filterNode: PointShadowFilterCallback,
): () => void {
  const previousNode = shadow.shadowNode
  const previousFilter = 'filterNode' in shadow ? shadow.filterNode : undefined
  // Public WebGPURenderer filterNode hook, missing in @types/three 0.186.
  const hooks = Object.assign(shadow, { shadowNode: node, filterNode })
  return () => {
    if (hooks.shadowNode === node) shadow.shadowNode = previousNode
    if (hooks.filterNode === filterNode) Object.assign(hooks, { filterNode: previousFilter })
  }
}

/**
 * Keeps the shadow camera independent of the real light's attenuation.
 * The unparented proxy is never added to the scene and cannot illuminate it.
 * Three's stock node still renders all six faces and supplies the comparison
 * depth; the extra TSL gate clips receivers to an Euclidean world radius.
 */
export function createRangedPointShadow(light: THREE.PointLight, filter: ShadowFilter = 'soft'): RangedPointShadow {
  const shadow = light.shadow
  const proxy = new THREE.PointLight()
  // lightShadowMatrix must use PointShadowNode's cubemap matrix, never LightShadow's target path.
  proxy.castShadow = true
  proxy.shadow = shadow
  const node = new THREE.PointShadowNode(proxy, shadow)
  // Of the render, not of the object: three does not write an object's uniforms again while that object stands still,
  // and a wall has to see the light move.
  const center = uniform(proxy.position).setGroup(renderGroup)
  const radius = uniform(0).setGroup(renderGroup)
  // Fn parameters are proxy arrays: nested functions need a fresh named-argument object.
  // Three 0.187's stock PCF compares each sample at its own depth, from the fragment's distance to the light, not one shared dp.
  const sample: PointShadowFilterCallback = filter === 'fast'
    ? ({ depthTexture, bd3D, dp }) => BasicPointShadowFilter({ depthTexture, bd3D, dp })
    : ({ depthTexture, bd3D, distance, shadow: filterShadow }) => PointShadowFilter({ depthTexture, bd3D, distance, shadow: filterShadow })
  const filterNode: PointShadowFilterCallback = Fn((inputs: PointFilterInputs) =>
    positionWorld.sub(center).length().lessThanEqual(radius).select(sample(inputs), float(1)),
  )
  const unlinkHooks = installShadowHooks(shadow, node, filterNode)
  let disposed = false

  return {
    node,
    sync(maxDistance) {
      if (disposed) return
      const range = light.distance > 0 ? Math.min(light.distance, maxDistance) : maxDistance
      light.getWorldPosition(proxy.position)
      proxy.updateMatrixWorld()
      radius.value = range
      shadow.camera.near = Math.min(0.1, range / 100)
      shadow.camera.far = range
      shadow.camera.updateProjectionMatrix()
    },
    dispose() {
      if (disposed) return
      disposed = true
      node.dispose()
      unlinkHooks()
    },
  }
}
