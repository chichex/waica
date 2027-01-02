import { collisionMaskTargets } from '../collision-category.js'
import { Collider } from '../components/collider.js'
import type { Entity } from '../entity.js'
import type { Game } from '../game.js'
import type { BodyRecord } from './body-sync.js'
import { namesLayers, passesThrough } from './passes-through.js'
import type { PhysicsWorld } from './physics-world.js'
import type { RapierCollider } from './rapier-module.js'

/** The mask a Collider has when nothing was declared: every layer. */
function isDefaultMask(mask: readonly string[]): boolean {
  return mask.length === 1 && mask[0] === '*'
}

/**
 * Whether `self` is notified about `target` (ADR 0016's directional
 * interest). A sensor always has an interest, its `collidesWith` (default
 * every layer), except that the default mask leaves out the level's fixed
 * solids: a 2D Hitbox never sees a Solid, so a pickup resting on the floor is
 * not told about the floor every step; naming their layer still works. A
 * solid collider has no interest until it declares a mask of its own
 * (inference 14, issue #159): the default `['*']` on a solid means "no
 * interest", so a wall or a character is not woken by every trigger it touches.
 */
function interestedIn(self: BodyRecord, target: BodyRecord): boolean {
  const { collider } = self
  const defaultMask = isDefaultMask(collider.collidesWith)
  if (!self.sensor && defaultMask) return false
  if (defaultMask && !target.sensor && target.kind === 'fixed') return false
  return collisionMaskTargets(collider.collidesWith, target.collider.layer)
}

type OverlapPair = readonly [BodyRecord, BodyRecord]

type SpawnOrder = (a: BodyRecord, b: BodyRecord) => boolean

/** The bodies that a sensor overlaps, once each however many shapes of the two do. */
function overlapping(world: PhysicsWorld, sensor: BodyRecord): Iterable<BodyRecord> {
  const others = new Map<Entity, BodyRecord>()
  for (const own of sensor.shapes) {
    world.raw.intersectionPairsWith(own, (shape) => {
      const other = world.recordOfCollider(shape.handle)
      if (other && other.entity !== sensor.entity && !others.has(other.entity)) others.set(other.entity, other)
    })
  }
  return others.values()
}

/** The solid bodies that the shapes of `body` overlap, of those it goes through (ADR 0097): with no contact computed, a query finds them. */
function queried(world: PhysicsWorld, body: BodyRecord): BodyRecord[] {
  const others: BodyRecord[] = []
  const collect = (shape: RapierCollider): boolean => {
    const other = world.recordOfCollider(shape.handle)
    if (other && passesThrough(body, other)) others.push(other)
    return true
  }
  const flags = world.R.QueryFilterFlags.EXCLUDE_SENSORS
  for (const own of body.shapes.filter((shape) => shape.isEnabled())) {
    world.raw.intersectionsWithShape(own.translation(), own.rotation(), own.shape, collect, flags)
  }
  return others
}

/** A shape made of the vertices of a file: Rapier builds it again for each query made with it. */
const isHeavy = ({ forms }: BodyRecord): boolean => forms.some((form) => form === 'mesh' || form === 'hull')

/**
 * The solid bodies that `body` goes through and overlaps. A level that lets
 * ghosts through is a mesh of many triangles, so there the ghosts ask; it only
 * asks itself about another as heavy as it is.
 */
function passedThrough(body: BodyRecord, records: readonly BodyRecord[], ask: (body: BodyRecord) => BodyRecord[]): BodyRecord[] {
  if (!isHeavy(body)) return ask(body)
  const passing = records.filter((other) => passesThrough(body, other))
  const light = passing.filter((other) => !isHeavy(other) && ask(other).includes(body))
  return passing.some(isHeavy) ? [...light, ...ask(body).filter(isHeavy)] : light
}

/** The overlaps of the solid pairs that go through each other, once per pair of entities, the earlier-spawned side first. */
function passingPairs(world: PhysicsWorld, records: readonly BodyRecord[], spawnedBefore: SpawnOrder): OverlapPair[] {
  const paired = new Map<Entity, Set<Entity>>()
  const partnersOf = (entity: Entity): Set<Entity> => {
    const partners = paired.get(entity) ?? new Set<Entity>()
    paired.set(entity, partners)
    return partners
  }
  // Each body asks once a step, however many heavy ones it may be crossing.
  const answers = new Map<BodyRecord, BodyRecord[]>()
  const ask = (body: BodyRecord): BodyRecord[] => {
    const answer = answers.get(body) ?? queried(world, body)
    answers.set(body, answer)
    return answer
  }
  const pairs: OverlapPair[] = []
  for (const body of records.filter(namesLayers)) {
    for (const other of passedThrough(body, records, ask)) {
      if (partnersOf(body.entity).has(other.entity)) continue
      partnersOf(body.entity).add(other.entity)
      partnersOf(other.entity).add(body.entity)
      pairs.push(spawnedBefore(other, body) ? [other, body] : [body, other])
    }
  }
  return pairs
}

/**
 * Every overlap that is told by `onCollide`, as a frozen snapshot: those of the
 * sensors, each pair once and the earlier-spawned sensor first, then those of
 * the solids that go through each other.
 */
function overlapPairs(game: Game, world: PhysicsWorld): OverlapPair[] {
  const records = world.bodiesOf(game.entities)
  const spawnIndex = new Map(records.map((record, index) => [record, index]))
  const spawnedBefore: SpawnOrder = (a, b) => (spawnIndex.get(a) ?? 0) < (spawnIndex.get(b) ?? 0)
  const pairs: OverlapPair[] = []
  for (const sensor of records.filter((record) => record.sensor)) {
    for (const other of overlapping(world, sensor)) {
      // Two sensors see each other: the earlier one reports the pair.
      if (!(other.sensor && spawnedBefore(other, sensor))) pairs.push([sensor, other])
    }
  }
  if (world.passing.inUse) pairs.push(...passingPairs(world, records, spawnedBefore))
  return pairs
}

/** Both entities of a snapshotted pair are alive, still carry the Collider it was taken from and neither has turned it off. */
function stillOverlapping(world: PhysicsWorld, [first, second]: OverlapPair): boolean {
  return (
    first.entity.alive &&
    second.entity.alive &&
    first.entity.get(Collider) === first.collider &&
    second.entity.get(Collider) === second.collider &&
    !world.turnedOff(first.entity) &&
    !world.turnedOff(second.entity)
  )
}

/** `onCollide(other)` on every component of `self`'s entity, when its interest names `other`'s layer. */
function notify(self: BodyRecord, other: BodyRecord): void {
  if (!interestedIn(self, other)) return
  for (const component of [...self.entity.components]) component.onCollide?.(other.entity)
}

/**
 * The 3D counterpart of the Hitbox trigger dispatch (CA-16): after the physics
 * step, every overlap involving a sensor Collider fires `onCollide(other)` on
 * the components of each side whose interest names the other's layer, every
 * step while they overlap. Two solid bodies that go through each other are told
 * the same way (ADR 0097). Pairs are frozen first and each is re-checked live,
 * like the 2D dispatch.
 */
export function dispatchSensorCollisions(game: Game, world: PhysicsWorld): void {
  if (!world.hasSensors && !world.passing.inUse) return
  for (const pair of overlapPairs(game, world)) {
    if (!stillOverlapping(world, pair)) continue
    const [first, second] = pair
    notify(first, second)
    if (stillOverlapping(world, pair)) notify(second, first)
  }
}
