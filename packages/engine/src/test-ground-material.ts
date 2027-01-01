import * as THREE from 'three/webgpu'
import { defined } from './test-support.js'

export const GROUND_TEXTURES = [2, 3, 5, 7].map((texturePeriod, index) => ({ texture: `src/art/layer-${index}.png`, texturePeriod }))

/** Read the actual texture uniforms in the mesh's albedo graph, not requests to the resolver. */
export function groundSamplers(material: THREE.Material | THREE.Material[]): Map<THREE.Texture, number[]> {
  if (!(material instanceof THREE.MeshStandardNodeMaterial || material instanceof THREE.MeshLambertNodeMaterial)) throw new Error('expected a lit ground material')
  const sampled = new Map<THREE.Texture, number[]>()
  defined(material.colorNode).traverse((node) => {
    if (!(node instanceof THREE.TextureNode) || sampled.has(node.value)) return
    const uvConstants: number[] = []
    node.uvNode?.traverse((part) => {
      if (part instanceof THREE.ConstNode && typeof part.value === 'number') uvConstants.push(part.value)
    })
    sampled.set(node.value, uvConstants)
  })
  return sampled
}
