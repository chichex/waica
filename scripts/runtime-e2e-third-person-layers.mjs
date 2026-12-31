// Issue #460, ADR 0068: a clip on part of the body, on the demo's Knight, in the
// third-person leg (runtime-e2e-third-person.mjs). The demo ships no layer, so
// the leg's copy of the scene gives the Player one on its arms, and empty
// entities hung from its feet and a hand say where those bones are. Two Run
// Sessions with the same controls walk it, one without the layer: the feet must
// be in the same places on the same steps, and the hand must not.
import assert from 'node:assert/strict'
import { animationOf, CLIPS } from './runtime-e2e-animation.mjs'
import { SCENE, withoutSkeletons, withSession } from './runtime-e2e-third-person-play.mjs'

/** The clip of the Knight's own that holds its arms up: the one it falls with. */
const HELD = 'Jump_Idle'
const LAYERS = { arms: { bones: ['upperarm.l', 'upperarm.r'], clip: HELD } }
const FEET = { 'Left Foot': 'foot.l', 'Right Foot': 'foot.r' }
const HAND = 'Right Hand'
const MARKERS = { ...FEET, [HAND]: 'handslot.r' }
/** How far apart, at least, the two walks must hold the hand: a margin, not a tolerance. */
const MIN_HAND_APART = 0.1
/** The steps of the walk the bones are read after: two phases of its cycle. */
const READ_AFTER = [30, 11]

/** The demo with no skeleton, the markers hung from the Player's bones and, if given, `layers` on its Animator. */
const marked = (layers) => (scene) => {
  withoutSkeletons(scene)
  scene.entities.push(...Object.entries(MARKERS).map(([name, bone]) => ({ name, parent: 'Player', bone })))
  if (layers) scene.entities.find((entity) => entity.name === 'Player').overrides = { Animator: { layers } }
}

/** The Player and its bones' places at each reading of a walk to the right, counted in steps from a fresh scene. */
async function walk(context, name, layers) {
  return withSession(context, marked(layers), async ({ control, look, screenshot }) => {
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

/** The Knight walks with Jump_Idle on its arms, and its legs walk as they do without it. */
export async function exerciseLayers(context) {
  const plain = await walk(context, 'none', undefined)
  const layered = await walk(context, 'arms', LAYERS)
  return READ_AFTER.map((_, index) => {
    const [without, held] = [plain[index], layered[index]]
    const detail = JSON.stringify({ without, held })
    for (const { player } of [without, held]) {
      const { state, clip } = animationOf(player)
      assert.deepEqual({ state, clip }, { state: 'walk', clip: CLIPS.locomotion }, `the Player must walk on Locomotion with a layer and without; ${detail}`)
    }
    assert.equal(without.player.animator.layers, undefined, `an Animator with no layer must show none; ${detail}`)
    assert.deepEqual(held.player.animator.layers, { arms: { current: HELD, weights: { [HELD]: 1 } } }, `inspect_runtime must show the layer's clip at weight 1; ${detail}`)
    assert.deepEqual(held.player.position, without.player.position, `the layer must not move the Player; ${detail}`)
    for (const foot of Object.keys(FEET)) assert.deepEqual(held.places[foot], without.places[foot], `the layer must leave the ${foot} where the walk puts it; ${detail}`)
    const [a, b] = [held.places[HAND], without.places[HAND]]
    const handApart = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
    assert.ok(handApart >= MIN_HAND_APART, `the layer must hold the hand elsewhere; ${JSON.stringify({ handApart })} ${detail}`)
    return { feet: Object.keys(FEET).map((foot) => held.places[foot]), handApart }
  })
}
