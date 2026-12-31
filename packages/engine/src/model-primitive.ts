// What a Model draws without a file: a basic shape of one color.
import * as THREE from 'three/webgpu'

export type ModelShape = 'box' | 'sphere' | 'plane'

export const MODEL_SHAPES: readonly ModelShape[] = ['box', 'sphere', 'plane']

/** The mesh of a shape, and the geometry and the material its Model created for it, and so disposes. The game may give the mesh another material. */
export interface Primitive {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material>
  readonly material: THREE.MeshStandardNodeMaterial
}

/** One unit of the shape: a box of side 1, a sphere of diameter 1, a plane of side 1 lying flat on the ground (normal up). */
function primitiveGeometry(shape: ModelShape): THREE.BufferGeometry {
  switch (shape) {
    case 'sphere':
      return new THREE.SphereGeometry(0.5, 32, 16)
    case 'plane':
      return new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    case 'box':
      return new THREE.BoxGeometry(1, 1, 1)
  }
}

export function createPrimitive(shape: ModelShape, { color, size }: { color: number; size: number }): Primitive {
  const material = new THREE.MeshStandardNodeMaterial({ color })
  const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(primitiveGeometry(shape), material)
  mesh.scale.setScalar(size)
  return { mesh, material }
}

/** The box around the shape at its size, in the frame of its Model. */
export function primitiveBounds({ mesh }: Primitive): THREE.Box3 {
  mesh.updateMatrix()
  return new THREE.Box3().setFromArray(mesh.geometry.getAttribute('position').array).applyMatrix4(mesh.matrix)
}

export function disposePrimitive({ mesh, material }: Primitive): void {
  mesh.geometry.dispose()
  material.dispose()
}
