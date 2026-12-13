import * as THREE from 'three/webgpu'
import { describe, expect, it } from 'vitest'
import { GridFrame } from './grid-frame.js'
import { defined } from './test-support.js'

// Issue #386, ADR 0064: what hangs from a Grid Frame stands at its parent's
// world position, never turned or scaled with it.

const round = (values: readonly number[]): number[] => values.map((value) => Number(value.toFixed(6)) || 0)

/** A node placed, turned and mirrored as a 2D entity's can be, holding a frame with one marker 1 unit along x. */
function placed(): { node: THREE.Group; frame: GridFrame; marker: THREE.Object3D } {
  const scene = new THREE.Scene()
  const node = new THREE.Group()
  node.position.set(3, 2, 0.5)
  node.rotation.z = Math.PI / 4
  node.scale.set(-2, 3, 1)
  scene.add(node)
  const frame = new GridFrame()
  node.add(frame)
  const marker = new THREE.Object3D()
  marker.position.set(1, 0, 0)
  frame.add(marker)
  return { node, frame, marker }
}

/** The linear part of a world matrix in the plane: its x and y axes. */
const axes = ({ elements: e }: THREE.Matrix4): number[] => round([e[0] ?? 0, e[1] ?? 0, e[4] ?? 0, e[5] ?? 0])

describe('GridFrame', () => {
  it("stands at its parent's origin, unturned and unscaled, when three updates the scene", () => {
    const { node, marker } = placed()
    defined(node.parent).updateMatrixWorld()
    expect(round(marker.getWorldPosition(new THREE.Vector3()).toArray())).toEqual([4, 2, 0.5])
    expect(axes(marker.matrixWorld)).toEqual([1, 0, 0, 1])
  })

  it('places the same way when a world position is read on demand', () => {
    const { marker } = placed()
    // No scene update first: getWorldPosition updates the chain above the marker itself.
    expect(round(marker.getWorldPosition(new THREE.Vector3()).toArray())).toEqual([4, 2, 0.5])
    expect(axes(marker.matrixWorld)).toEqual([1, 0, 0, 1])
  })

  it('follows its parent as it moves, and keeps its own offset', () => {
    const { node, frame, marker } = placed()
    frame.position.set(0, 0, 0.25)
    node.position.set(-1, 5, 0)
    defined(node.parent).updateMatrixWorld()
    expect(round(marker.getWorldPosition(new THREE.Vector3()).toArray())).toEqual([0, 5, 0.25])
  })

  it('stands at its own transform without a parent', () => {
    const frame = new GridFrame()
    frame.position.set(2, 1, 0)
    const marker = new THREE.Object3D()
    frame.add(marker)
    frame.updateMatrixWorld()
    expect(round(marker.getWorldPosition(new THREE.Vector3()).toArray())).toEqual([2, 1, 0])
  })
})
