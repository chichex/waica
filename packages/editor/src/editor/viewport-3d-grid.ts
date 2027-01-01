import { THREE, setEmissive, type Game } from '@waica/engine'
import {
  cameraFar, cameraNear, cameraPosition, cameraProjectionMatrixInverse, cameraWorldMatrix, float, Fn, mix, smoothstep,
  uniform, uv, vec2, vec3, vec4, viewZToPerspectiveDepth,
} from 'three/tsl'
import type { GridSettings } from '../project/editor-settings'
import { screenTriangle } from './viewport-3d-screen'
import { addOverlay } from './viewport-selection-gizmos'

export const GRID_STYLE = { majorEvery: 10, minor: 0x34345a, major: 0x5c5c92, xAxis: 0xd8484f, zAxis: 0x4a74e0 }

/** Dot with a view ray (z = -1) for the inverse view depth of its hit on y=0. Positive only toward the ground. */
export function groundPlaneInView(camera: THREE.Camera, plane = new THREE.Vector3()): THREE.Vector3 {
  const { elements } = camera.matrixWorld
  const [, x, , , , y, , , , z, , , , eyeY] = elements
  return eyeY === 0 ? plane.setScalar(0) : plane.set(x, y, z).divideScalar(-eyeY)
}

/** Anti-aliased line coverage from its distance and the world footprint of this pixel. */
function lineCoverage(distance: THREE.Node<'vec2'>, footprint: THREE.Node<'vec2'>): THREE.Node<'vec2'> {
  return smoothstep(0, 1, distance.div(footprint.max(1e-8))).oneMinus()
}

function periodicLines(at: THREE.Node<'vec2'>): THREE.Node<'float'> {
  const footprint = at.fwidth()
  const distance = at.add(0.5).fract().sub(0.5).abs()
  // Once many lines cross a pixel, fade them rather than drawing a solid plane or moiré.
  const lines = lineCoverage(distance, footprint).mul(smoothstep(0.25, 1, footprint).oneMinus())
  return lines.x.max(lines.y)
}

const gridColor = (hex: number) => uniform(new THREE.Color(hex))

function setGridNodes(material: THREE.NodeMaterial, cell: THREE.Node<'float'>): void {
  const ndc = uv().mul(vec2(2, -2)).add(vec2(-1, 1))
  material.vertexNode = vec4(ndc, 0.5, 1)
  // Blend after opaque depth is ready, but before transparent surfaces (including refraction).
  material.blending = THREE.CustomBlending
  material.blendSrc = THREE.SrcAlphaFactor
  material.blendDst = THREE.OneMinusSrcAlphaFactor
  material.blendSrcAlpha = THREE.OneFactor
  material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor
  material.depthTest = true
  material.depthWrite = false
  material.fog = false

  const plane = uniform(new THREE.Vector3()).onRenderUpdate(({ camera }, node) => camera ? groundPlaneInView(camera, node.value) : undefined)
  // A perspective inverse projection applied to this clip position yields z = -1 before division by w.
  const ray = cameraProjectionMatrixInverse.mul(vec4(ndc, 1, 1)).xyz
  const inverseDepth = ray.dot(plane)
  const depth = float(1).div(inverseDepth.max(float(1).div(cameraFar)))
  material.depthNode = viewZToPerspectiveDepth(depth.negate(), cameraNear, cameraFar)

  material.outputNode = Fn(() => {
    const at = cameraPosition.add(cameraWorldMatrix.mul(vec4(ray, 0)).xyz.mul(depth)).xz.toVar()
    const cells = at.div(cell).toVar()
    const minor = periodicLines(cells)
    const major = periodicLines(cells.div(GRID_STYLE.majorEvery))
    const axes = lineCoverage(at.abs(), at.fwidth()).toVar()
    const alpha = minor.max(major).max(axes.x).max(axes.y).toVar()
    const weight = alpha.max(1e-8)
    const plain = mix(
      gridColor(GRID_STYLE.minor).setName('editorGridMinor'),
      gridColor(GRID_STYLE.major).setName('editorGridMajor'),
      major.div(weight),
    )
    const color = mix(mix(plain, gridColor(GRID_STYLE.xAxis), axes.y.div(weight)), gridColor(GRID_STYLE.zAxis), axes.x.div(weight))
    const fade = smoothstep(0.25, 0.9, depth.div(cameraFar)).oneMinus()
    inverseDepth.lessThanEqual(float(1).div(cameraFar)).or(depth.lessThan(cameraNear)).or(alpha.equal(0)).discard()
    return vec4(vec3(color), alpha.mul(fade).mul(0.7))
  })()
}

export class GridMaterial extends THREE.NodeMaterial {
  readonly cell = uniform(1).setName('editorGridCell')

  constructor() {
    super()
    setGridNodes(this, this.cell)
  }
}

/** The XZ grid covers only the viewport, whatever the lens or the cell size. */
export function createGrid3d(game: Game) {
  const material = new GridMaterial()
  const surface = screenTriangle(material)
  const overlay = new THREE.Group().add(surface)
  overlay.name = 'waica:editor-grid-3d'
  // Group order sorts before mesh renderOrder. Be last even after opaque Models inside ordered groups.
  overlay.renderOrder = Number.POSITIVE_INFINITY
  overlay.visible = false
  setEmissive(surface, true)
  addOverlay(game, overlay)
  return (grid: GridSettings, visible: boolean): void => {
    overlay.visible = visible
    material.cell.value = grid.size
  }
}
