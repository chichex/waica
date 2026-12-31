import { MovingPlatform } from '@waica/behaviors'
import { THREE, type Game } from '@waica/engine'
import { prefabGroup } from './prefab-groups'
import { helperLineMaterial, perComponent } from './viewport-3d-helpers'

function pathVertices(platform: MovingPlatform): number[] {
  const path = platform.pathIn3D()
  if (!Array.isArray(path)) return []
  const points: number[] = []
  let last = [0, 0, 0]
  for (const point of path) {
    if (!Array.isArray(point) || point.length !== 3) return []
    const parts: readonly unknown[] = point
    const xyz = parts.filter((part): part is number => typeof part === 'number' && Number.isFinite(Math.fround(part)))
    if (xyz.length !== 3) return []
    points.push(...last, ...xyz)
    last = xyz
  }
  if (platform.loop === true && points.length > 0) points.push(...last, 0, 0, 0)
  return points
}

/** The selected platform's effective path, in world axes, using the usual edit overlay lifetime. */
export function createPlatformPaths(game: Game) {
  const place = perComponent<MovingPlatform, THREE.LineSegments>(game, () => {
    const line = new THREE.LineSegments(new THREE.BufferGeometry(), helperLineMaterial())
    line.name = 'waica:editor-platform-path'
    return line
  })
  return (names: readonly string[]): void => {
    const selected = new Set(names.flatMap((name) => {
      const entity = game.find(name)
      return entity ? prefabGroup(entity) : []
    }))
    const platforms = [...selected].flatMap((entity) => {
      const component = entity.get(MovingPlatform)
      return component ? [{ entity, component }] : []
    })
    for (const { entity, component, object } of place(platforms)) {
      object.position.copy(entity.position)
      const vertices = pathVertices(component)
      const signature = vertices.join(',')
      if (object.userData.path === signature) continue
      object.userData.path = signature
      object.geometry.dispose()
      object.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
    }
  }
}
