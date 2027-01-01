import * as THREE from 'three/webgpu'
import type { WeightMapImage } from './heightmap-png.js'

/** Unlike decorative textures, this is linear data with row zero at V=0. */
export function weightMapTexture(image?: WeightMapImage): THREE.DataTexture {
  const texture = new THREE.DataTexture(image ? rgbaHalf(image.rgb) : null, image?.width, image?.height, THREE.RGBAFormat, THREE.HalfFloatType)
  texture.minFilter = texture.magFilter = THREE.LinearFilter
  return texture
}

function rgbaHalf(rgb: Float32Array): Uint16Array<ArrayBuffer> {
  const rgba = new Uint16Array(rgb.length / 3 * 4)
  const half = (weight: number) => THREE.DataUtils.toHalfFloat(weight)
  for (let from = 0, to = 0; from < rgb.length; from += 3, to += 4) {
    rgba[to] = half(rgb[from] ?? 0)
    rgba[to + 1] = half(rgb[from + 1] ?? 0)
    rgba[to + 2] = half(rgb[from + 2] ?? 0)
    rgba[to + 3] = 0x3c00 // 1.0; source alpha is not a weight.
  }
  return rgba
}
