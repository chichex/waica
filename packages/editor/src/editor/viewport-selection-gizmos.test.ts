import { THREE, type Game } from '@waica/engine'
import { expect, it } from 'vitest'
import { addOverlay, rectLoop } from './viewport-selection-gizmos'

it("keeps every material of an overlay, its children's included, out of the scene's fog (issue #476)", () => {
  const scene = new THREE.Scene()
  const materials = [new THREE.LineBasicMaterial(), new THREE.MeshBasicMaterial(), new THREE.MeshStandardMaterial()] as const
  const overlay = new THREE.Group().add(
    new THREE.LineSegments(new THREE.BufferGeometry(), materials[0]),
    new THREE.Mesh(new THREE.BufferGeometry(), [materials[1], materials[2]]),
  )
  addOverlay({ scene } as unknown as Game, overlay)
  expect(overlay.parent).toBe(scene)
  expect(materials.map(({ fog }) => fog)).toEqual([false, false, false])
})

it('outlines a rectangle with a closed THREE.Line, which WebGPURenderer draws (it rejects LineLoop)', () => {
  const outline = rectLoop(0xffb703)
  const position = outline.geometry.getAttribute('position')
  const corner = (index: number): number[] => [position.getX(index), position.getY(index), position.getZ(index)]

  expect((outline as unknown as { isLineLoop?: boolean }).isLineLoop).toBeUndefined()
  expect(outline).toBeInstanceOf(THREE.Line)
  expect(position.count).toBe(5)
  expect(corner(4)).toEqual(corner(0))
  expect([corner(0), corner(1), corner(2), corner(3)]).toEqual([
    [-0.5, -0.5, 0],
    [0.5, -0.5, 0],
    [0.5, 0.5, 0],
    [-0.5, 0.5, 0],
  ])
})
