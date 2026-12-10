import { Component, Entity, SIMULATION_TIME_EPSILON, type PositionJson } from '@waica/engine'
import { isPlayer } from './player-identity.js'

/** What `spawn` carries on `game.events`. */
export interface SpawnEvent {
  /** The Spawner's entity. */
  spawner: Entity
  /** What it spawned. */
  entity: Entity
}

/** Whether a `spawn` payload really carries a spawner and its spawn: `game.events` hands handlers `unknown`. */
export function isSpawnEvent(payload: unknown): payload is SpawnEvent {
  if (typeof payload !== 'object' || payload === null) return false
  return Reflect.get(payload, 'spawner') instanceof Entity && Reflect.get(payload, 'entity') instanceof Entity
}

/**
 * Spawns a prefab every `interval` seconds (issue #201): a nest, a pipe, a
 * summoning circle. It keeps at most `max` of its own spawns alive at once,
 * stops for good after `total` (0: never), and with a `range` spawns only
 * while a player is within it. Each spawn appears at the entity's position
 * plus `offset` (world axes; z ignored in 2D), named after the spawner
 * (`Nest-1`, `Nest-2`…), plays `spawnSound` there and emits `spawn`.
 *
 * Its timer runs only while it may spawn — room for one more, spawns left,
 * a player near when it has a range — so a freed place is filled `interval`
 * seconds later. The first spawn comes as soon as it may.
 *
 * A prefab it cannot spawn (none set, or not registered) warns once and is
 * not tried again until `prefab` changes. The Spawners of its spawns never
 * spawn a prefab up their line, so a prefab that spawns itself stops at its
 * own spawns, and a loop through other prefabs once it comes round.
 */
export class Spawner extends Component {
  static override componentName = 'Spawner'
  static override params = {
    prefab: { label: 'Prefab', ref: 'prefab' as const },
    interval: { label: 'Interval', min: 0.1, max: 60, step: 0.1 },
    max: { label: 'Alive at once', min: 1, max: 50, step: 1 },
    total: { label: 'In all (0: no limit)', min: 0, max: 999, step: 1 },
    range: { label: 'Player range (0: always)', min: 0, max: 50, step: 0.5 },
    offset: { label: 'Spawn offset', kind: 'vector3' as const },
    spawnSound: { label: 'Spawn sound', ref: 'sound' as const },
  }
  static override transient = ['remaining', 'count', 'live', 'refused', 'lineage', 'warned']

  /** The prefab it spawns. */
  prefab = ''
  /** Seconds between spawns, counted only while it may spawn. */
  interval = 3
  /** How many of its spawns may be alive at once. */
  max = 3
  /** How many it spawns in all; 0 never stops. */
  total = 0
  /** How near a player must be for it to spawn; 0 spawns whether or not one is. */
  range = 0
  /** Where spawns appear, from the entity's position, on the world axes. */
  offset: [number, number, number] = [0, 0, 0]
  /** Sound played where each spawn appears. Empty plays nothing. */
  spawnSound = ''

  /** Seconds until the next spawn. */
  private remaining = 0
  /** How many it has spawned. */
  private count = 0
  /** Its spawns, alive when last pruned. */
  private live: Entity[] = []
  /** The prefab it could not spawn: not tried again until `prefab` changes. */
  private refused: string | null = null
  /** The prefabs whose Spawners spawned this entity, oldest first: it never spawns one of them. */
  private lineage: readonly string[] = []
  /** The problems it already warned about. */
  private readonly warned = new Set<string>()

  /** Its spawns that are still alive, oldest first: a snapshot. */
  get spawns(): readonly Entity[] {
    return [...this.alive()]
  }

  /** How many it has spawned so far. */
  get spawned(): number {
    return this.count
  }

  override onUpdate(dt: number): void {
    if (!this.entity.alive || !this.maySpawn()) return
    this.remaining -= dt
    // Steps of 1/60 s do not add up to a round interval exactly.
    if (this.remaining > SIMULATION_TIME_EPSILON) return
    this.spawn()
  }

  /** Spawns one now, whatever the timer and the limits, and restarts the timer. Returns it, or null (warning once) when the prefab cannot be spawned. */
  spawn(): Entity | null {
    if (this.prefab === this.refused) return null
    const spawned = this.registered()
      ? this.game.spawnPrefab(this.prefab, { name: `${this.entity.name}-${this.count + 1}`, position: this.spawnPoint() })
      : null
    this.remaining = this.interval
    if (!spawned) {
      this.refused = this.prefab
      this.warnOnce(this.prefab ? `there is no prefab "${this.prefab}", so it spawns nothing` : 'no prefab is set, so it spawns nothing')
      return null
    }
    this.count += 1
    this.live.push(spawned)
    this.passLineage(spawned)
    const { x, y, z } = spawned.position
    if (this.spawnSound) this.game.audio.play(this.spawnSound, { at: { x, y, z } })
    const event: SpawnEvent = { spawner: this.entity, entity: spawned }
    this.game.events.emit('spawn', event)
    return spawned
  }

  /** Whether it may spawn now: a prefab it can, none up its line, room, spawns left, and a player near when it has a range. */
  private maySpawn(): boolean {
    if (this.prefab === this.refused || this.lineage.includes(this.prefab)) return false
    if (this.alive().length >= this.max) return false
    if (this.total > 0 && this.count >= this.total) return false
    return this.range <= 0 || this.playerNear()
  }

  private playerNear(): boolean {
    const filter = { exclude: this.entity, where: isPlayer, maxDistance: this.range }
    const { x, y, z } = this.entity.position
    const near = this.game.space === '3d' ? this.game.query.nearest({ x, y, z }, filter) : this.game.query.nearest(x, y, filter)
    return near !== null
  }

  private spawnPoint(): PositionJson {
    const { x, y, z } = this.entity.position
    const [ox, oy, oz] = this.offset
    return this.game.space === '3d' ? [x + ox, y + oy, z + oz] : [x + ox, y + oy]
  }

  /** Its spawns still alive, pruned in place only when one has died. */
  private alive(): Entity[] {
    if (this.live.some((entity) => !entity.alive)) this.live = this.live.filter((entity) => entity.alive)
    return this.live
  }

  /** Whether `prefab` is set and registered, checked before spawnPrefab so the engine does not warn on every try. */
  private registered(): boolean {
    const prefabs = this.game.registry?.prefabs
    return this.prefab !== '' && (prefabs === undefined || Object.hasOwn(prefabs, this.prefab))
  }

  /** Hands this Spawner's line, plus its prefab, to the Spawners of `spawned`, warning when one would spawn a prefab up that line. */
  private passLineage(spawned: Entity): void {
    const lineage = [...this.lineage, this.prefab]
    for (const component of spawned.components) {
      if (!(component instanceof Spawner)) continue
      component.lineage = lineage
      if (lineage.includes(component.prefab)) this.warnOnce(`its spawns spawn "${component.prefab}" again, so theirs spawn nothing`)
    }
  }

  private warnOnce(problem: string): void {
    if (this.warned.has(problem)) return
    this.warned.add(problem)
    console.warn(`[waica] Spawner on "${this.entity.name}": ${problem}.`)
  }
}
