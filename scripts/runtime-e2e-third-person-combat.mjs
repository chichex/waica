// Issue #181 CA-36: the third-person demo's fight and respawn, played through
// the Runtime Bridge one Simulation Step at a time: a skeleton's strike lands,
// a roll through the next one leaves the Player's health as it was, the
// Player's own strikes kill the skeleton, and a Player killed after touching a
// checkpoint comes back there with full health. Issue #208: a skeleton walks
// round to the platform's step and up it to the Player standing there. Issue
// #207: a roll in the open travels the motor's roll plus its root motion.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { withoutSkeletons, withSession } from './runtime-e2e-third-person-play.mjs'

/** Steps per second of simulation (the engine's fixed 1/60 s step). */
const STEPS_PER_SECOND = 60

/** What the fight reads each step: each named entity's state, health and position, from one snapshot. */
async function peek({ helpers, client, project }, names) {
  const inspected = await helpers.call(client, 'inspect_runtime', { project_path: project, entity_names: names })
  assert.equal(inspected.isError, undefined, `inspect_runtime failed: ${JSON.stringify(inspected)}`)
  const stateOf = (entity, type) => entity.components.find((component) => component.type === type)?.state
  const read = (name) => {
    const entity = inspected.structuredContent.snapshot.entities.find((candidate) => candidate.name === name)
    assert.ok(entity, `the snapshot must hold ${name}`)
    return {
      state: stateOf(entity, 'StateMachine')?.current,
      health: stateOf(entity, 'Health'),
      checkpoint: stateOf(entity, 'Checkpoint'),
      motor: stateOf(entity, 'CharacterMotor'),
      loaded: stateOf(entity, 'Animator')?.loaded,
      rootMotion: stateOf(entity, 'Animator')?.rootMotion,
      position: entity.transform.position,
      grounded: inspected.structuredContent.snapshot.physics?.bodies.find((body) => body.entity === name)?.grounded,
    }
  }
  return Object.fromEntries(names.map((name) => [name, read(name)]))
}

/** Steps one frame at a time until `done(peeked)` holds, at most `limit` frames; returns that snapshot, or throws with the last one. */
async function stepUntil(context, run, { names, done, limit, what }) {
  let peeked
  for (let frame = 0; frame <= limit; frame += 1) {
    peeked = await peek(context, names)
    if (done(peeked)) return peeked
    await run.control('step')
  }
  throw new Error(`${what} never happened within ${limit} frames; ${JSON.stringify(peeked)}`)
}

const FIGHTERS = ['Player', 'Skeleton Gate']
const planar = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

/** The direction Action that walks the Player toward `to` with the camera looking toward -z. */
function toward(from, to) {
  const dx = to.x - from.x
  const dz = to.z - from.z
  if (Math.abs(dx) > Math.abs(dz)) return dx > 0 ? 'right' : 'left'
  return dz > 0 ? 'down' : 'up'
}

/** One skeleton 2.5 in front of the Player (which stands at z 3.5 facing -z), and a Player that can take twenty hits. */
const duel = (scene) => {
  scene.entities = scene.entities.filter((entity) => entity.prefab !== 'characters/skeleton' || entity.name === 'Skeleton Gate')
  scene.entities.find((entity) => entity.name === 'Skeleton Gate').position = [0, 0, 1]
  scene.entities.find((entity) => entity.name === 'Player').overrides = { Health: { max: 20 } }
}

/** The skeleton's first strike lands: the Player's health drops in the step its attack begins. */
async function strikeLands(context, run) {
  const struck = await stepUntil(context, run, { names: FIGHTERS, done: (seen) => seen['Skeleton Gate'].state === 'attack', limit: 400, what: "the skeleton's first strike" })
  const { health } = struck.Player
  assert.ok(health.current < health.max, `a skeleton's strike must land on the Player; ${JSON.stringify(struck)}`)
  return health.current
}

/** The skeleton's windup, in seconds: the `timer:` edge out of `windup` in the Project's own skeleton prefab, which the Game runs. */
async function windupSeconds({ project }) {
  const prefab = JSON.parse(await readFile(path.join(project, 'src/characters/skeleton.character.json'), 'utf8'))
  const machine = prefab.components.find((component) => component.type === 'StateMachine')
  const edge = machine?.props?.states?.windup?.transitions?.find((transition) => transition.on.startsWith('timer:'))
  assert.ok(edge, `the skeleton prefab's windup must end on a timer; ${JSON.stringify(machine?.props?.states?.windup)}`)
  return Number(edge.on.slice('timer:'.length))
}

/**
 * The next strike meets the Player mid-roll, dodging into the skeleton so the strike still reaches it: its health stays as it was.
 * The roll's Dodge_Forward moves the Player by its root travel on the way (issue #207): the Animator's `rootMotion` adds up above 0.
 */
async function rollThroughStrike(context, run, health) {
  const winding = await stepUntil(context, run, { names: FIGHTERS, done: (seen) => seen['Skeleton Gate'].state === 'windup', limit: 400, what: 'the next windup' })
  // The strike comes at the end of the skeleton's windup; a roll started a fifth of its length before it covers it.
  const strikeAt = Math.round((await windupSeconds(context)) * STEPS_PER_SECOND)
  const rollSteps = Math.round(winding.Player.motor.dodgeDuration * STEPS_PER_SECOND)
  await run.control('step', { frames: strikeAt - Math.round(rollSteps / 5) })
  const action = toward(winding.Player.position, winding['Skeleton Gate'].position)
  await run.control('hold', { action })
  await run.control('press', { action: 'dodge' })
  let rootTravel = 0
  const strikes = (seen) => {
    rootTravel += Math.hypot(seen.Player.rootMotion?.x ?? 0, seen.Player.rootMotion?.z ?? 0)
    return seen['Skeleton Gate'].state === 'attack'
  }
  const striking = await stepUntil(context, run, { names: FIGHTERS, done: strikes, limit: 30, what: 'the strike during the roll' })
  await run.control('release', { action })
  assert.equal(striking.Player.state, 'roll', `the strike must meet the Player mid-roll; ${JSON.stringify(striking)}`)
  await run.control('step', { frames: 3 })
  const after = await peek(context, FIGHTERS)
  assert.equal(after.Player.health.current, health, `a strike during the roll must leave the Player's health as it was; ${JSON.stringify({ striking, after })}`)
  assert.ok(planar(striking.Player.position, striking['Skeleton Gate'].position) <= 1.6, `the roll must keep the Player within the strike's reach; ${JSON.stringify(striking)}`)
  assert.ok(rootTravel > 0.01, `the roll's Dodge_Forward must move the Player by its root travel (issue #207); ${JSON.stringify({ rootTravel, striking })}`)
  return { health: after.Player.health.current, rootTravel }
}

/** The Player closes in and strikes until the skeleton is in its die state. */
async function killSkeleton(context, run) {
  for (let round = 0; round < 12; round += 1) {
    const seen = await peek(context, FIGHTERS)
    if (seen['Skeleton Gate'].state === 'die') return { rounds: round, skeleton: seen['Skeleton Gate'] }
    const action = toward(seen.Player.position, seen['Skeleton Gate'].position)
    await run.control('hold', { action })
    await stepUntil(context, run, { names: FIGHTERS, done: (now) => planar(now.Player.position, now['Skeleton Gate'].position) <= 1.4, limit: 60, what: 'closing in' })
    await run.control('release', { action })
    await run.control('press', { action: 'attack' })
    await run.control('step', { frames: 70 })
  }
  throw new Error(`the skeleton never reached its die state; ${JSON.stringify(await peek(context, FIGHTERS))}`)
}

/** CA-36: a strike lands, a roll through the next leaves the health as it was, and the Player kills the skeleton. */
export async function exerciseCombat(context) {
  return withSession(context, duel, async (run) => {
    const hit = await strikeLands(context, run)
    const rolled = await rollThroughStrike(context, run, hit)
    const killed = await killSkeleton(context, run)
    return { healthAfterHit: hit, healthAfterRoll: rolled.health, rollRootTravel: rolled.rootTravel, rounds: killed.rounds, skeletonState: killed.skeleton.state }
  })
}

/** The Player's Animator clips as the Project's own prefab declares them, with Dodge_Forward played in place. */
async function clipsWithDodgeInPlace({ project }) {
  const prefab = JSON.parse(await readFile(path.join(project, 'src/characters/player.character.json'), 'utf8'))
  const clips = prefab.components.find((component) => component.type === 'Animator')?.props?.clips
  assert.equal(clips?.Dodge_Forward?.rootMotion, true, `the Player prefab's Dodge_Forward must declare rootMotion; ${JSON.stringify(clips)}`)
  const dodge = Object.fromEntries(Object.entries(clips.Dodge_Forward).filter(([key]) => key !== 'rootMotion'))
  return { ...clips, Dodge_Forward: dodge }
}

/** One roll from the Player's spawn toward -z, where nothing stands for 6 units: how far it went and the root motion its Animator asked for. */
async function rollInTheOpen(context, edit) {
  return withSession(context, edit, async (run) => {
    const ready = await stepUntil(context, run, { names: ['Player'], done: (seen) => seen.Player.loaded === true && seen.Player.grounded === true && seen.Player.state === 'idle', limit: 600, what: 'the Player loaded and standing' })
    await run.control('hold', { action: 'up' })
    await run.control('press', { action: 'dodge' })
    let rootTravel = 0
    let seen = ready
    for (let frame = 0; frame < 40; frame += 1) {
      await run.control('step')
      if (frame === 0) await run.control('release', { action: 'up' })
      seen = await peek(context, ['Player'])
      rootTravel += Math.hypot(seen.Player.rootMotion?.x ?? 0, seen.Player.rootMotion?.z ?? 0)
    }
    return { moved: planar(ready.Player.position, seen.Player.position), rootTravel, state: seen.Player.state }
  })
}

/**
 * Issue #207: the same roll in the open, once as the demo ships it and once
 * with Dodge_Forward in place. Root motion must ask for most of the clip's
 * 0.25 root travel, and the Player must go that much farther than the roll
 * in place: positions, so a root motion that moved nothing fails.
 */
export async function exerciseOpenRoll(context) {
  const inPlaceClips = await clipsWithDodgeInPlace(context)
  const shipped = await rollInTheOpen(context, withoutSkeletons)
  const inPlace = await rollInTheOpen(context, (scene) => {
    withoutSkeletons(scene)
    scene.entities.find((entity) => entity.name === 'Player').overrides = { Animator: { clips: inPlaceClips } }
  })
  const report = JSON.stringify({ shipped, inPlace })
  assert.ok(shipped.rootTravel > 0.2, `the roll's Dodge_Forward must ask for most of its 0.25 root travel; ${report}`)
  assert.equal(inPlace.rootTravel, 0, `a Dodge_Forward in place must ask for no root travel; ${report}`)
  assert.ok(Math.abs(shipped.moved - inPlace.moved - shipped.rootTravel) < 0.01, `root motion must take the Player as much farther as it asked; ${report}`)
  return { shipped, inPlace, extra: shipped.moved - inPlace.moved }
}

/** Skeleton East on the floor west of the raised platform, and the Player on the platform's east side, clear of the goal chest. */
const onThePlatform = (scene) => {
  scene.entities = scene.entities.filter((entity) => entity.prefab !== 'characters/skeleton' || entity.name === 'Skeleton East')
  scene.entities.find((entity) => entity.name === 'Skeleton East').position = [3, 0, -6]
  scene.entities.find((entity) => entity.name === 'Player').position = [7.75, 0.5, -5.5]
}

const CHASE = ['Player', 'Skeleton East']

/**
 * Issue #208: the skeleton reaches a Player standing on the platform. The
 * straight line crosses the platform's 0.45 edge, which no body climbs, so it
 * must walk round to the step and up it; it winds up standing on the platform.
 */
export async function exerciseChase(context) {
  return withSession(context, onThePlatform, async (run) => {
    for (let chunk = 0; chunk < 60; chunk += 1) {
      const seen = await peek(context, CHASE)
      const skeleton = seen['Skeleton East']
      if (skeleton.state === 'windup') {
        assert.ok(skeleton.position.y > 0.4 && skeleton.position.x > 3.8, `the skeleton must wind up on the platform; ${JSON.stringify(seen)}`)
        return { windupAfterSteps: chunk * 10, skeletonAt: skeleton.position }
      }
      await run.control('step', { frames: 10 })
    }
    throw new Error(`the skeleton never reached the Player on the platform; ${JSON.stringify(await peek(context, CHASE))}`)
  })
}

/** One skeleton near Checkpoint West, and a Player one hit from death. */
const ambush = (scene) => {
  scene.entities = scene.entities.filter((entity) => entity.prefab !== 'characters/skeleton' || entity.name === 'Skeleton West')
  scene.entities.find((entity) => entity.name === 'Skeleton West').position = [-7, 0, -1]
  const player = scene.entities.find((entity) => entity.name === 'Player')
  // On Checkpoint West's line, so walking left enters its sensor, on the floor in front of the west wall's banner.
  player.position = [0, 0, 4]
  player.overrides = { Health: { max: 1 } }
}

const RESPAWN = ['Player', 'Checkpoint West']

/**
 * Where Checkpoint West respawns the Player, as a literal: on the floor 1 in
 * front of the west wall's inner face (x -9.5), level with the banner. Not
 * derived from the Checkpoint's spawnOffset math, so a bug shared by the
 * engine and this driver cannot pass; scene-checkpoints.test.ts ties the
 * demo's banner, sensor and spawn to the walls.
 */
const WEST_SPAWN = { x: -8.5, y: 0, z: 4 }

/** CA-36: the Player touches Checkpoint West, dies to the skeleton, and comes back there with full health. */
export async function exerciseRespawn(context) {
  return withSession(context, ambush, async (run) => {
    await run.control('hold', { action: 'left' })
    const touched = await stepUntil(context, run, { names: RESPAWN, done: (seen) => seen['Checkpoint West'].checkpoint?.active === true, limit: 150, what: 'touching Checkpoint West' })
    await run.control('release', { action: 'left' })
    await stepUntil(context, run, { names: RESPAWN, done: (seen) => seen.Player.state === 'die', limit: 600, what: "the Player's death" })
    const back = await stepUntil(context, run, { names: RESPAWN, done: (seen) => seen.Player.state === 'idle', limit: 400, what: 'the respawn' })
    assert.ok(touched['Checkpoint West'].position.x < WEST_SPAWN.x, `Checkpoint West must hang on the west wall, behind its spawn; ${JSON.stringify(touched['Checkpoint West'].position)}`)
    const checkpoint = WEST_SPAWN
    assert.ok(planar(back.Player.position, checkpoint) < 0.6, `the Player must come back at the checkpoint; ${JSON.stringify({ back, checkpoint })}`)
    assert.ok(Math.abs(back.Player.position.y - WEST_SPAWN.y) < 0.1, `the Player must come back standing on the floor; ${JSON.stringify(back.Player.position)}`)
    assert.equal(back.Player.health.current, back.Player.health.max, `the Player must come back with full health; ${JSON.stringify(back.Player.health)}`)
    return { respawnedAt: back.Player.position, checkpoint, health: back.Player.health.current }
  })
}
