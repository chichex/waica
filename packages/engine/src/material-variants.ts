// Materials made out of the ones of a file, for what draws it in a way the file does not say (issue #490, ADR 0083).
import type * as THREE from 'three/webgpu'

/**
 * One variant of each material: a clone with a change. All that ask for the
 * variant of a material get the same one, so it is built once and outlives any
 * scene, as the file does in the cache, and it is freed with its material. What
 * a game changes later in the material does not reach it.
 */
export class MaterialVariants {
  private readonly made = new WeakMap<THREE.Material, THREE.Material>()

  constructor(private readonly change: (variant: THREE.Material) => void) {}

  of(material: THREE.Material): THREE.Material {
    const kept = this.made.get(material)
    if (kept) return kept
    const variant = material.clone()
    this.change(variant)
    this.made.set(material, variant)
    const free = (): void => {
      material.removeEventListener('dispose', free)
      this.made.delete(material)
      variant.dispose()
    }
    material.addEventListener('dispose', free)
    return variant
  }
}
