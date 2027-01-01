// Test support for the still shadows (ADR 0090), excluded from builds: three's own shadow nodes draw over the fake
// renderer, which here projects the scene as three does and says what it was asked to do to each map, in order.
import * as THREE from 'three/webgpu'
import { frustumOf } from './in-view.js'
import { fakeRendering, type FakeWebGPURenderer } from './test-renderer.js'

export type ShadowOp =
  | { readonly kind: 'clear'; readonly target: unknown; readonly face: number }
  | { readonly kind: 'draw'; readonly target: unknown; readonly face: number; readonly autoClear: boolean; readonly objects: readonly THREE.Object3D[] }
  | { readonly kind: 'copy'; readonly from: THREE.Texture; readonly to: THREE.Texture }

function isDrawable(object: THREE.Object3D): object is THREE.Mesh {
  return object instanceof THREE.Mesh
}

/** Every mesh that three would hand to the render object function from `camera`. */
function project(object: THREE.Object3D, camera: THREE.Camera, visit: (mesh: THREE.Mesh) => void): void {
  if (!object.visible) return
  if (isDrawable(object) && object.layers.test(camera.layers) && (!object.frustumCulled || object.intersectsFrustum(frustumOf(camera)))) visit(object)
  for (const child of object.children) project(child, camera, visit)
}

/**
 * Records what is done to the shadow maps from here on. A render with no render object function is a draw of the scene
 * by a camera: `main` stands for what three would do in the middle of it.
 */
export function watchShadows(renderer: FakeWebGPURenderer, main: (scene: THREE.Scene, camera: THREE.Camera) => void = () => {}): ShadowOp[] {
  const ops: ShadowOp[] = []
  let drawn: THREE.Object3D[] = []
  renderer.renderObject = (...draw: unknown[]) => { drawn.push(draw[0] as THREE.Object3D) }
  renderer.clear = () => { ops.push({ kind: 'clear', target: renderer.renderTarget, face: renderer.activeCubeFace }) }
  renderer.copyTextureToTexture = (...textures: unknown[]) => {
    const [from, to] = textures as THREE.Texture[]
    if (from && to) ops.push({ kind: 'copy', from, to })
  }
  fakeRendering.onRender = (world, eye) => {
    const scene = world as THREE.Scene
    const camera = eye as unknown as THREE.Camera
    const draw = renderer.renderObjectFunction
    if (!draw) {
      scene.updateMatrixWorld()
      camera.updateMatrixWorld()
      main(scene, camera)
      return
    }
    drawn = []
    const { renderTarget: target, activeCubeFace: face, autoClear } = renderer
    project(scene, camera, (mesh) => draw(mesh, scene, camera, mesh.geometry, mesh.material, null))
    ops.push({ kind: 'draw', target, face, autoClear, objects: drawn })
  }
  return ops
}

/** The render of a camera, in the middle of which a map is drawn. */
export interface DrawingRender {
  readonly renderer: FakeWebGPURenderer
  readonly scene: THREE.Scene
  readonly camera: THREE.Camera
}

/** What three's shadow node has, and @types/three leaves out, for its map to be drawn outside a build. */
interface BuiltNode {
  readonly shadow: THREE.LightShadow
  shadowMap: THREE.RenderTarget | null
  updateShadow(render: DrawingRender): void
}

/** The map that building the node's shader would make. */
function makeMap(node: THREE.ShadowNode, size: number): THREE.RenderTarget {
  const cube = node instanceof THREE.PointShadowNode
  const map = cube ? new THREE.CubeRenderTarget(size) : new THREE.RenderTarget(size, size)
  return Object.assign(map, { depthTexture: cube ? new THREE.CubeDepthTexture(size) : new THREE.DepthTexture(size, size) })
}

/** Draws a node's map as three does in the middle of a render. */
export function drawShadowMap(node: THREE.ShadowNode, render: DrawingRender): void {
  const built = node as unknown as BuiltNode
  built.shadowMap ??= makeMap(node, built.shadow.mapSize.x)
  built.shadow.map = built.shadowMap
  built.updateShadow(render)
}

/** The meshes that the ops drew, and no others: what was drawn into any map, each as often as it was. */
export function drawnMeshes(ops: readonly ShadowOp[]): THREE.Object3D[] {
  return ops.flatMap((op) => (op.kind === 'draw' ? op.objects : []))
}

/** The ops by name, as `clear`, `copy` and `draw:wall,hero`, a draw over what is there as `over:hero`. */
export function opsByName(ops: readonly ShadowOp[]): string[] {
  return ops.map((op) => {
    if (op.kind !== 'draw') return op.kind
    return `${op.autoClear ? 'draw' : 'over'}:${op.objects.map(({ name }) => name).join(',')}`
  })
}
