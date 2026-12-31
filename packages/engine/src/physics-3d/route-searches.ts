import type { Entity } from '../entity.js'
import type { PhysicsWorld } from './physics-world.js'

/** @internal A due 3D route plan, optionally followed by a second search for the same mover. */
export interface RouteSearch {
  since: number
  run(): RouteSearch | undefined
}

type Prepare = (level: object) => RouteSearch | undefined

interface Turn {
  order: number
  search: RouteSearch
}

const byPriority = (a: Turn, b: Turn): number => a.search.since - b.search.since || a.order - b.order

/** Collects live route followers during updates and pays for their searches in the same Simulation Step. */
export class RouteSearches {
  readonly retrySteps: number
  private readonly budget: number
  private readonly intents = new Map<Entity, Prepare>()
  private collecting = false
  private lastLevel: object = {}

  /** Identity of the fixed geometry seen at the last dispatch. */
  get level(): object {
    return this.lastLevel
  }

  constructor({ searches = 1, retrySteps = 60 }: { searches?: number; retrySteps?: number } = {}) {
    this.budget = Number.isSafeInteger(searches) && searches >= 1 && searches <= 4 ? searches : 1
    this.retrySteps = Number.isSafeInteger(retrySteps) && retrySteps > 0 ? retrySteps : 60
  }

  begin(): void {
    this.collecting = true
  }

  end(): void {
    this.collecting = false
    this.intents.clear()
  }

  /**
   * Register only for this Simulation Step; waiting age belongs to the Route, not the physics world.
   * A mover stepped outside a step's updates, as from a `game.time` timer, has no batch to share a
   * budget with: it plans at once, as it did before there was a budget.
   */
  request(entity: Entity, prepare: Prepare): void {
    if (this.collecting) {
      this.intents.set(entity, prepare)
      return
    }
    const world = entity.game.physics.world
    if (!world || !entity.alive || !world.recordOf(entity)) return
    this.lastLevel = world.navigationLevel()
    let search = prepare(this.lastLevel)
    while (search) search = search.run()
  }

  resolve(world: PhysicsWorld, entities: readonly Entity[]): void {
    this.collecting = false
    if (this.intents.size === 0) return
    this.lastLevel = world.navigationLevel()
    let followers = 0
    const waiting: Turn[] = []
    entities.forEach((entity, order) => {
      const prepare = this.intents.get(entity)
      if (!prepare || !entity.alive || !world.recordOf(entity)) return
      followers += 1
      const search = prepare(this.level)
      if (search) waiting.push({ order, search })
    })
    this.intents.clear()
    waiting.sort(byPriority)
    // A small group can pay for both ends of each Patrol in the request step.
    const budget = followers <= 2 ? 2 * followers : this.budget
    for (let used = 0; used < budget; used += 1) {
      const turn = waiting.shift()
      if (!turn) break
      const next = turn.search.run()
      if (!next) continue
      waiting.push({ order: turn.order, search: next })
      waiting.sort(byPriority)
    }
  }
}
