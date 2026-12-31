import * as THREE from 'three/webgpu'
import { expect, it } from 'vitest'
import { MaterialVariants } from './material-variants.js'

it('makes one variant of a material, once, and leaves the material as it was (issue #490)', () => {
  const variants = new MaterialVariants((variant) => Object.assign(variant, { opacity: 0.5 }))
  const [leaves, bark] = [new THREE.MeshStandardMaterial({ name: 'leaves' }), new THREE.MeshStandardMaterial({ name: 'bark' })]

  const variant = variants.of(leaves)

  expect(variants.of(leaves)).toBe(variant)
  expect(variants.of(bark)).not.toBe(variant)
  expect([variant.name, variant.opacity, leaves.opacity]).toEqual(['leaves', 0.5, 1])
})

it('frees a variant with its material, also the variant of a variant, and makes another if the material is used again', () => {
  const [first, second] = [new MaterialVariants(() => {}), new MaterialVariants(() => {})]
  const material = new THREE.MeshStandardMaterial()
  const [once, twice] = [first.of(material), second.of(first.of(material))]
  const freed: string[] = []
  once.addEventListener('dispose', () => freed.push('once'))
  twice.addEventListener('dispose', () => freed.push('twice'))

  material.dispose()
  material.dispose()

  expect(freed.sort()).toEqual(['once', 'twice'])
  expect(first.of(material)).not.toBe(once)
})
