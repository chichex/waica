import { createContext, useContext } from 'react'
import type { SceneSpace } from '@waica/engine'
import { useArchetype } from '../../project/archetype'

/** A prefab definition has no scene space. */
export const PlatformPathSpace = createContext<SceneSpace | undefined>(undefined)

function prefabPathSpace(value: unknown, defaultSpace: SceneSpace): SceneSpace {
  // An empty path has no point to tell the space by.
  if (value === undefined || (Array.isArray(value) && value.length === 0)) return defaultSpace
  const authoredXyz = Array.isArray(value) && value.some((point: unknown) => Array.isArray(point) && point.length === 3)
  return authoredXyz ? '3d' : '2d'
}

export function usePlatformPathRow(value: unknown): { axes: readonly ('x' | 'y' | 'z')[]; value: unknown } {
  const space = useContext(PlatformPathSpace)
  const archetype = useArchetype()
  return (space ?? prefabPathSpace(value, archetype.space)) === '3d'
    ? { axes: ['x', 'y', 'z'], value: value === undefined ? [[4, 0, 0]] : value }
    : { axes: ['x', 'y'], value: value === undefined ? [[4, 0]] : value }
}
