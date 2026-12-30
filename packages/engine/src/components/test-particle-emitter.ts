import { Mesh, Vector3, type BufferGeometry, type MeshBasicMaterial } from 'three/webgpu'
import { vi } from 'vitest'
import type { TextureBackend } from '../assets/texture-backend.js'
import { Game } from '../game.js'
import type { GameOptions } from '../game-options.js'

export type ParticleMesh = Mesh<BufferGeometry, MeshBasicMaterial>

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

export function installParticleTestDom(): void {
  document.body.innerHTML = ''
  vi.stubGlobal('ResizeObserver', ResizeObserverStub)
}

export function makeParticleGame(textures?: TextureBackend, options: Partial<GameOptions> = {}): Game {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, {
    clientWidth: { value: 640 },
    clientHeight: { value: 360 },
  })
  document.body.append(canvas)
  return new Game({ canvas, ...(textures ? { textures } : {}), ...options })
}

export function particleMeshes(game: Game): ParticleMesh[] {
  return game.scene.children.filter(
    (child): child is ParticleMesh => child instanceof Mesh,
  )
}

export function particleMesh(game: Game): ParticleMesh {
  const mesh = particleMeshes(game)[0]
  if (!mesh) throw new Error('expected particle mesh')
  return mesh
}

/** The corner `index` (0 to 3, in the order of the UVs) of the quad in `slot`, in the world. */
export function particleCorner(mesh: ParticleMesh, slot: number, index: number): Vector3 {
  return new Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'), slot * 4 + index)
}

/** The center of every quad the last frame drew, on the three axes. */
export function particlePoints(mesh: ParticleMesh): number[][] {
  return Array.from({ length: mesh.geometry.drawRange.count / 6 }, (_, slot) =>
    particleCorner(mesh, slot, 0).add(particleCorner(mesh, slot, 2)).divideScalar(2).toArray(),
  )
}

export function particleCenters(mesh: ParticleMesh): number[] {
  const positions = mesh.geometry.getAttribute('position')
  const result: number[] = []
  for (let slot = 0; slot < mesh.geometry.drawRange.count / 6; slot += 1) {
    const first = slot * 4
    result.push(
      (positions.getX(first) + positions.getX(first + 1)
        + positions.getX(first + 2) + positions.getX(first + 3)) / 4,
      (positions.getY(first) + positions.getY(first + 1)
        + positions.getY(first + 2) + positions.getY(first + 3)) / 4,
    )
  }
  return result
}
