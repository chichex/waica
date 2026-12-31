// Test support for the copies of a Model (issue #482), excluded from builds:
// the meshes that draw them, asked for what each pass would draw as three
// asks, since the fake renderer draws nothing.
import * as THREE from 'three/webgpu'
import { meshesUnder } from './test-game-3d.js'
import type { AnyMesh } from './test-sprite-batches.js'
import { defined } from './test-support.js'

const isInstanced = (mesh: AnyMesh): mesh is THREE.InstancedMesh => mesh instanceof THREE.InstancedMesh

/** The meshes of the copies under a Model's root, one for each material: the ones the camera draws and the ones of the shadow maps. */
export function copyMeshes(root: THREE.Object3D | null): { seen: THREE.InstancedMesh[]; casting: THREE.InstancedMesh[] } {
  const meshes = meshesUnder(defined(root, 'a root')).filter(isInstanced)
  return { seen: meshes.filter((mesh) => !mesh.castShadow), casting: meshes.filter((mesh) => mesh.castShadow) }
}

/** Where each instance a mesh would draw now stands, in the frame of the mesh. */
export function drawnMatrices(mesh: THREE.InstancedMesh): THREE.Matrix4[] {
  return Array.from({ length: mesh.count }, (_, index) => {
    const matrix = new THREE.Matrix4()
    mesh.getMatrixAt(index, matrix)
    return matrix
  })
}

/** The x of each instance a mesh would draw now: enough to tell which copies they are. */
export const drawnAt = (mesh: THREE.InstancedMesh): number[] => drawnMatrices(mesh).map(({ elements }) => Math.round((elements[12] ?? 0) * 1000) / 1000 + 0)

type RenderHook = Parameters<THREE.Object3D['onBeforeRender']>
type ShadowHook = Parameters<THREE.Object3D['onBeforeShadow']>

/** three is about to draw `mesh` from `camera`, whose matrices are current. */
export function beforeRender(mesh: THREE.Object3D, camera: THREE.Camera): void {
  mesh.updateWorldMatrix(true, false)
  mesh.onBeforeRender(...([null, null, camera, null, null, null] as unknown as RenderHook))
}

/** What `mesh` draws in the shadow map that `camera` draws, between the two calls that three makes around it. */
export function inShadowMap<T>(mesh: THREE.Object3D, camera: THREE.Camera, look: () => T): T {
  const hook = [null, null, camera, camera, null, null, null] as unknown as ShadowHook
  mesh.updateWorldMatrix(true, false)
  mesh.onBeforeShadow(...hook)
  const seen = look()
  mesh.onAfterShadow(...hook)
  return seen
}

/** A camera at `from` that looks at `to`, with its matrices current. */
export function lookingFrom(from: [number, number, number], to: [number, number, number], camera: THREE.Camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100)): THREE.Camera {
  camera.position.set(...from)
  camera.lookAt(...to)
  camera.updateMatrixWorld()
  return camera
}
