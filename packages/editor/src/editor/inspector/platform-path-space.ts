import { createContext } from 'react'
import type { SceneSpace } from '@waica/engine'

/** A prefab definition has no scene space: its authored points decide the arity there. */
export const PlatformPathSpace = createContext<SceneSpace | undefined>(undefined)

export function platformPathAxes(value: unknown, space: SceneSpace | undefined): readonly ('x' | 'y' | 'z')[] {
  const authoredXyz = Array.isArray(value) && value.some((point: unknown) => Array.isArray(point) && point.length === 3)
  return space === '3d' || (space === undefined && authoredXyz) ? ['x', 'y', 'z'] : ['x', 'y']
}
