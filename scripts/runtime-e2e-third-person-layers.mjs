// Issues #460 and #465, ADR 0068 and ADR 0073: a clip on part of the body, on the
// demo's Knight, in the third-person leg (runtime-e2e-third-person.mjs). The demo
// ships no layer, so the leg's copy of the scene gives the Player one on its arms,
// and empty entities hung from its feet and a hand say where those bones are.
// Three Run Sessions with the same controls walk it: without the layer, with one
// that replaces the pose of the arms and with one that adds the same clip to it.
// The feet must be in the same places on the same steps in the three, and the hand
// in another place in each: a layer that replaced instead of adding would put it
// where the second one does.
import assert from 'node:assert/strict'
import { animationOf, CLIPS } from './runtime-e2e-animation.mjs'
import { SCENE, withoutSkeletons, withSession } from './runtime-e2e-third-person-play.mjs'

/** The clip of the Knight's own that holds its arms up: the one it falls with. */
const HELD = 'Jump_Idle'
const REPLACING = { bones: ['upperarm.l', 'upperarm.r'], clip: HELD }
/** The same clip on the same bones, as how far it holds the arms from the idle pose. */
const ADDITIVE = { ...REPLACING, mode: 'additive', reference: CLIPS.idle }
/** What inspect_runtime shows of the layer that replaces, from the first step on. */
const PLAYING = { current: HELD, weights: { [HELD]: 1 } }
const FEET = { 'Left Foot': 'foot.l', 'Right Foot': 'foot.r' }
const HAND = 'Right Hand'
const MARKERS = { ...FEET, [HAND]: 'handslot.r' }
/** How far apart, at least, two of the walks must hold the hand: a margin, not a tolerance (from the clips' own keys, 0.19 or more). */
const MIN_HAND_APART = 0.1
/** The steps of the walk the bones are read after: two phases of its cycle. */
const READ_AFTER = [30, 11]

/** The demo with no skeleton, the markers hung from the Player's bones and, if given, `arms` as a layer of its Animator. */
const marked = (arms) => (scene) => {
  withoutSkeletons(scene)
  scene.entities.push(...Object.entries(MARKERS).map(([name, bone]) => ({ name, parent: 'Player', bone })))
  if (arms) scene.entities.find((entity) => entity.name === 'Player').overrides = { Animator: { layers: { arms } } }
}

/** The Player and its bones' places at each reading of a walk to the right, counted in steps from a fresh scene. */
async function walk(context, name, arms) {
  return withSession(context, marked(arms), async ({ control, look, screenshot }) => {
    await control('scene', { scene: SCENE })
    await control('step', { frames: 20 })
    await control('hold', { action: 'right' })
    const readings = []
    for (const frames of READ_AFTER) {
      await control('step', { frames })
      const places = {}
      for (const marker of Object.keys(MARKERS)) places[marker] = (await look(marker)).position
      readings.push({ player: await look('Player'), places })
    }
    await context.keep(`layers-${name}`, await screenshot())
    return readings
  })
}

/** The Player walks with the layer as it does without it, but for the arms, and inspect_runtime shows `state` of the layer. */
function assertOnArmsAlone(without, layered, state) {
  const detail = JSON.stringify({ without, layered })
  for (const { player } of [without, layered]) {
    const { state: machine, clip } = animationOf(player)
    assert.deepEqual({ machine, clip }, { machine: 'walk', clip: CLIPS.locomotion }, `the Player must walk on Locomotion with a layer and without; ${detail}`)
  }
  assert.equal(without.player.animator.layers, undefined, `an Animator with no layer must show none; ${detail}`)
  assert.deepEqual(layered.player.animator.layers, { arms: state }, `inspect_runtime must show what the layer plays and how; ${detail}`)
  assert.deepEqual(layered.player.position, without.player.position, `the layer must not move the Player; ${detail}`)
  for (const foot of Object.keys(FEET)) assert.deepEqual(layered.places[foot], without.places[foot], `the layer must leave the ${foot} where the walk puts it; ${detail}`)
}

/** How far apart two readings hold the hand. */
function handApart(one, other) {
  const [a, b] = [one.places[HAND], other.places[HAND]]
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

/** The Knight walks with Jump_Idle on its arms, replacing their pose and then added to it, and its legs walk as they do without it. */
export async function exerciseLayers(context) {
  const plain = await walk(context, 'none', undefined)
  const replacing = await walk(context, 'arms', REPLACING)
  const additive = await walk(context, 'additive', ADDITIVE)
  return READ_AFTER.map((_, index) => {
    const [without, held, added] = [plain[index], replacing[index], additive[index]]
    assertOnArmsAlone(without, held, PLAYING)
    assertOnArmsAlone(without, added, { ...PLAYING, mode: 'additive', weight: 1 })
    const hand = { replacedFromWalk: handApart(held, without), addedFromWalk: handApart(added, without), addedFromReplaced: handApart(added, held) }
    for (const [pair, distance] of Object.entries(hand)) {
      assert.ok(distance >= MIN_HAND_APART, `each walk must hold the hand in a place of its own, and ${pair} is ${distance}; ${JSON.stringify({ hand, without, held, added })}`)
    }
    return { feet: Object.keys(FEET).map((foot) => without.places[foot]), hand }
  })
}
