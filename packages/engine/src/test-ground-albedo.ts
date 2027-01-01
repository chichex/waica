import { normalGeometry, positionGeometry } from 'three/tsl'
import * as THREE from 'three/webgpu'
import { defined } from './test-support.js'

type Vector = readonly number[]
interface SurfacePoint {
  position: Vector
  normal: Vector
  sample?: (texture: THREE.Texture, uv: Vector) => Vector
}

const operators: Record<string, (left: number, right: number) => number> = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b,
}

function pair(op: (a: number, b: number) => number, a: Vector, b: Vector): Vector {
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => op(defined(a[a.length === 1 ? 0 : i]), defined(b[b.length === 1 ? 0 : i])))
}

function math(node: THREE.MathNode, read: (input: THREE.Node) => Vector): Vector {
  const a = read(node.aNode)
  if (node.method === 'normalize') return a.map((value) => value / Math.hypot(...a))
  if (node.method === 'acos') return a.map((value) => Math.acos(value))
  const b = read(defined(node.bNode))
  if (node.method === 'max') return pair(Math.max, a, b)
  const c = read(defined(node.cNode))
  const factor = defined(c[0])
  if (node.method === 'clamp') return a.map((value) => THREE.MathUtils.clamp(value, defined(b[0]), factor))
  if (node.method === 'smoothstep') return [THREE.MathUtils.smoothstep(factor, defined(a[0]), defined(b[0]))]
  if (node.method === 'mix') return pair((low, high) => THREE.MathUtils.lerp(low, high, factor), a, b)
  throw new Error(`unsupported albedo math: ${node.method}`)
}

function values(node: THREE.Node): Vector | undefined {
  if (!(node instanceof THREE.ConstNode)) return undefined
  const value: unknown = node.value
  if (typeof value === 'number') return [value]
  if (value instanceof THREE.Color || value instanceof THREE.Vector2) return value.toArray()
  return undefined
}

/** Evaluate the small TSL albedo graph at a point without a renderer; other shader nodes are deliberately unsupported. */
export function evaluateGroundAlbedo(root: THREE.Node, point: SurfacePoint): Vector {
  const read = (node: THREE.Node): Vector => {
    if (node === positionGeometry) return point.position
    if (node === normalGeometry) return point.normal
    const constant = values(node)
    if (constant) return constant
    return expression(node, read, point)
  }
  return read(root)
}

function expression(node: THREE.Node, read: (input: THREE.Node) => Vector, point: SurfacePoint): Vector {
  if (node instanceof THREE.TextureNode) return defined(point.sample)(node.value, read(defined(node.uvNode)))
  if (node instanceof THREE.SplitNode) {
    const value = read(node.node)
    return [...node.components].map((component) => defined(value['xyzw'.indexOf(component)]))
  }
  if (node instanceof THREE.OperatorNode) return pair(defined(operators[node.op]), read(node.aNode), read(node.bNode))
  if (node instanceof THREE.MathNode) return math(node, read)
  if (node instanceof THREE.JoinNode) return node.nodes.flatMap(read)
  if (node instanceof THREE.VaryingNode) return read(node.node)
  if (node instanceof THREE.SubBuildNode) return read(node.node)
  throw new Error(`unsupported albedo node: ${node.type}`)
}
