import { THREE, Model, type Game } from '@waica/engine'
import { vi } from 'vitest'
import { fakeRendering, lastFakeRenderer } from '../../../engine/src/test-renderer'
import { defined } from '../../../engine/src/test-support'

export function modelMesh(game: Game, name: string): THREE.Mesh {
  let mesh: THREE.Mesh | undefined
  game.find(name)?.get(Model)?.root?.traverse((object) => {
    if (object instanceof THREE.Mesh) mesh ??= object
  })
  return defined(mesh, `the mesh of ${name}`)
}

/** The fake has no render list: feed the actual mask filter the visible meshes and record what it submits. */
export function maskDraws(game: Game) {
  const renderer = lastFakeRenderer()
  const rasterized = vi.fn<(...args: unknown[]) => void>()
  vi.spyOn(renderer, 'renderObject').mockImplementation(rasterized)
  fakeRendering.onRender = (scene, camera) => {
    const filter = renderer.getRenderObjectFunction()
    if (scene !== game.scene || !filter) return
    game.scene.traverseVisible((object) => {
      if (object instanceof THREE.Mesh && !Array.isArray(object.material)) {
        filter(object, game.scene, camera, object.geometry, object.material, null, null)
      }
    })
  }
  return rasterized
}
