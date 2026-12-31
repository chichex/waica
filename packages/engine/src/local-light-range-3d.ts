import { clearcoatNormalView, Fn, If, lightTargetDirection, normalView } from 'three/tsl'
import * as THREE from 'three/webgpu'

const MIN_LOCAL_LIGHTS = 10
// Bound the additional shader code, including in scenes with many other native lights.
const MAX_LIGHTS_IN_VARIANT = 40

type LocalLightNode = THREE.PointLightNode | THREE.SpotLightNode

function canSkipLight(light: THREE.Light | null): boolean {
  if (!light || light.castShadow || ('colorNode' in light && light.colorNode)) return false
  // Projected spot textures may use implicit derivatives; keep them out of divergent flow.
  return light.constructor === THREE.PointLight || (light instanceof THREE.SpotLight && light.constructor === THREE.SpotLight && !light.map)
}

type Float = THREE.Node<'float'>

const withinRange = Fn(([distance, cutoff]: [Float, Float]) => cutoff.greaterThan(0).and(distance.greaterThanEqual(cutoff)).not())
  .setLayout({ name: 'waicaLocalLightRange', type: 'bool', inputs: [{ name: 'distance', type: 'float' }, { name: 'cutoff', type: 'float' }] })

function reachesFragment(builder: THREE.NodeBuilder, node: LocalLightNode, direction: THREE.Node) {
  // The declarations omit the TSL value types of these native nodes.
  const vector = node.getLightVector(builder) as THREE.Node<'vec3'>
  const radial = withinRange(vector.length(), node.cutoffDistanceNode as Float)
  if (!(node instanceof THREE.SpotLightNode) || !node.light) return radial
  const cone = node.coneCosNode as Float
  const penumbra = node.penumbraCosNode as Float
  const angle = (direction as THREE.Node<'vec3'>).dot(lightTargetDirection(node.light))
  // With equal (or reversed) edges, native smoothstep has no defined result. Leave that light native.
  return penumbra.greaterThan(cone).not().or(radial.and(angle.lessThanEqual(cone).not()))
}

function usesNativeSurfaceLighting(model: unknown): model is THREE.PhysicalLightingModel | THREE.PhongLightingModel {
  return (model instanceof THREE.PhysicalLightingModel && model.constructor === THREE.PhysicalLightingModel)
    || (model instanceof THREE.PhongLightingModel && model.constructor === THREE.PhongLightingModel)
}

function prepareBranch(builder: THREE.NodeBuilder, lights: THREE.Light[]): boolean {
  if (lights.length < MIN_LOCAL_LIGHTS || lights.length > MAX_LIGHTS_IN_VARIANT) return false
  const { backend } = builder.renderer
  if (!(backend instanceof THREE.WebGPUBackend || backend instanceof THREE.WebGLBackend)) return false
  const { lightingModel } = builder.context as { lightingModel?: unknown }
  // Other models can do arbitrary work even for a zero light color (e.g. the shadow mask).
  if (!usesNativeSurfaceLighting(lightingModel) || lights.filter(canSkipLight).length < MIN_LOCAL_LIGHTS) return false
  // Material normal maps and flat normals may use implicit derivatives. Evaluate them before the first branch.
  normalView.toVar()
  if (lightingModel instanceof THREE.PhysicalLightingModel && lightingModel.clearcoat) clearcoatNormalView.toVar()
  return true
}

const installed = new WeakSet<THREE.LightsNode>()

/** Extend only the Game's own scene node. three still owns the light list, order, uniforms and program keys. */
export function installLocalLightRange(renderer: THREE.WebGPURenderer, scene: THREE.Scene): void {
  const lights = renderer.lighting?.getNode?.(scene)
  if (!lights || installed.has(lights)) return
  if (typeof lights.setupDirectLight !== 'function' || typeof lights.getBuiltinLights !== 'function') return
  installed.add(lights)
  const nativeDirect = lights.setupDirectLight.bind(lights)
  const branchByBuild = new WeakMap<THREE.NodeBuilder, boolean>()
  lights.setupDirectLight = (builder, node, data) => {
    if (!(node instanceof THREE.PointLightNode || node instanceof THREE.SpotLightNode) || !canSkipLight(node.light)) {
      nativeDirect(builder, node, data)
      return
    }
    let branch = branchByBuild.get(builder)
    if (branch === undefined) {
      branch = prepareBranch(builder, lights.getBuiltinLights())
      branchByBuild.set(builder, branch)
    }
    if (branch) If(reachesFragment(builder, node, data.lightDirection), () => nativeDirect(builder, node, data))
    else nativeDirect(builder, node, data)
  }
}
