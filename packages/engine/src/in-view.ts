// What a camera shows of a scene, asked outside of a render.
import * as THREE from 'three/webgpu'

/** Whether three draws the object: neither it nor what it hangs from is hidden. */
export function isShown(object: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) if (!at.visible) return false
  return true
}

/**
 * What the camera sees, by its matrices as they are: `updateMatrixWorld` or a render brings them up to date. It is in
 * the world or, with a `frame`, a world matrix, in the frame of what stands there.
 */
export function frustumOf(camera: THREE.Camera, frame = new THREE.Matrix4()): THREE.Frustum {
  const seen = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(frame)
  return new THREE.Frustum().setFromProjectionMatrix(seen, camera.coordinateSystem, camera.reversedDepth)
}

/**
 * Whether three would draw a mesh from where its world matrix puts it: it is shown and passes three's own culling,
 * `!frustumCulled || intersectsFrustum`. A skinned mesh that three has not drawn yet is out of view. three measures its
 * sphere in the pose of its first draw and keeps it, so measuring it here, in another pose, would change what three
 * culls and what a ray of the Pointer hits.
 */
export function isInView(mesh: THREE.Object3D, frustum: THREE.Frustum): boolean {
  if (!isShown(mesh)) return false
  if (!mesh.frustumCulled) return true
  if (mesh instanceof THREE.SkinnedMesh && mesh.boundingSphere === null) return false
  return mesh.intersectsFrustum(frustum)
}
