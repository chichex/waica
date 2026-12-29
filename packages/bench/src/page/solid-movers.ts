import { Component, DynamicBody, Solid, moveSolid, type SceneEntityJson, type SceneRegistry } from '@waica/engine'
import type { ScenarioPlan } from './scenarios.ts'

const SOLID_MOVERS_STEPS = 300
/** Where the lattice of still walls starts on both axes: outside the view and out of every mover's reach. */
export const FAR = 100
const WALL_COLUMNS = 25
const WALL_SPACING = 2
const WALKER_SIZE = 0.5

/** Walks its DynamicBody back and forth, always pressed down onto the floor. */
export class BenchWalker extends Component {
  static override componentName = 'BenchWalker'
  /** Radians its walk is ahead by, so the walkers do not move as one. */
  phase = 0
  private steps = 0

  override onUpdate(): void {
    const body = this.entity.get(DynamicBody)
    if (!body) return
    this.steps += 1
    body.vx = Math.cos(this.steps / 20 + this.phase) * 2
    body.vy = -3
  }
}

/** Moves its Solid back and forth with moveSolid, as a moving platform does. */
export class BenchShuttle extends Component {
  static override componentName = 'BenchShuttle'
  private steps = 0

  override onUpdate(): void {
    const solid = this.entity.get(Solid)
    if (!solid) return
    this.steps += 1
    moveSolid(solid, Math.cos(this.steps / 30) * 0.05, 0)
  }
}

/** The one still Solid the walkers touch. */
const FLOOR: SceneEntityJson = {
  name: 'Floor',
  position: [0, -4.5],
  components: [{ type: 'Solid', props: { width: 18, height: 1 } }],
}

function farWall(index: number): SceneEntityJson {
  const column = index % WALL_COLUMNS
  const row = Math.floor(index / WALL_COLUMNS)
  return {
    name: `Wall-${index}`,
    position: [FAR + column * WALL_SPACING, FAR + row * WALL_SPACING],
    components: [{ type: 'Solid', props: {} }],
  }
}

function walker(x: number, index: number, texture: string): SceneEntityJson {
  return {
    name: `Walker-${index}`,
    position: [x, -3.7],
    components: [
      { type: 'Sprite', props: { texture, width: WALKER_SIZE, height: WALKER_SIZE } },
      { type: 'BenchWalker', props: { phase: index } },
      { type: 'DynamicBody', props: { width: WALKER_SIZE, height: WALKER_SIZE } },
    ],
  }
}

/** Above the walkers' heads, so no walker ever starts a step inside one. */
function shuttle(x: number, index: number): SceneEntityJson {
  return {
    name: `Shuttle-${index}`,
    position: [x, 2],
    components: [{ type: 'Solid', props: { width: 3, height: 0.5 } }, { type: 'BenchShuttle', props: {} }],
  }
}

/**
 * Issue #397: `n` still Solids, a floor and `n - 1` walls far from everything,
 * around the same four DynamicBodies and two Solids `moveSolid` moves on every
 * step. The movers do the same work whatever `n` is, so the gap between the
 * two sizes is what a step pays for Solids nobody is near.
 */
export function solidMovers(n: number, texture: string, components: SceneRegistry['components']): ScenarioPlan {
  const walls = Array.from({ length: n - 1 }, (_, index) => farWall(index))
  const walkers = [-6, -2, 2, 6].map((x, index) => walker(x, index, texture))
  const shuttles = [-4, 4].map((x, index) => shuttle(x, index))
  return {
    scene: { waicaScene: 3, entities: [FLOOR, ...walls, ...shuttles, ...walkers] },
    registry: { components: { ...components, Solid, DynamicBody, BenchWalker, BenchShuttle } },
    preload: [texture],
    steps: SOLID_MOVERS_STEPS,
  }
}
