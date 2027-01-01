import { THREE } from '@waica/engine'

/** One triangle that covers the viewport; v grows down, like a three render target's UVs. */
export function screenTriangle(material: THREE.NodeMaterial) {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 2, 1, 0, -1], 2))
  const mesh = new THREE.Mesh(geometry, material)
  mesh.frustumCulled = false
  return mesh
}
