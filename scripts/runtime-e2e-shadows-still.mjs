// Issue #549, ADR 0090: what stands still is not drawn again into a shadow map, and the picture does not change.
import assert from 'node:assert/strict'
import { capturePair } from './runtime-e2e-shadows-capture.mjs'
import { FRAME, LIGHT_TYPES, model } from './runtime-e2e-shadows-fixtures.mjs'
import { assertReceiverPair, assertUnshadowed } from './runtime-e2e-shadows-pixels.mjs'

/** The box that stands still goes from this x to its opposite between the first two captures; the other one walks, a unit to each side of the middle. */
const STILL_X = -2.5
const WALK = 1
/** The walker stops at `LATER`, so by `HALTED` it counts as still too and a frame has nothing to draw into any map. */
const LATER = FRAME + 30
const HALTED = LATER + 20
/** A box that never moves, off to a side and to the front: a map copied the wrong way round would shadow its mirrored point. */
const POST = [3, 0.5, 2.5]
/** A Sun that shines towards the camera, and lamps that stand where it comes from. */
const LIGHTS = {
  sun: { position: [0, 0, 0], props: { intensity: 2, direction: [0, -1, 1] } },
  point: { position: [0, 5, -3.5], props: { intensity: 80, distance: 20, shadowMaxDistance: 15 } },
  spot: { position: [0, 5, -3.5], props: { intensity: 80, distance: 20, shadowMaxDistance: 15, angle: 50, direction: [0, -5, 3.5] } },
}

function stillScene(kind, shadows) {
  const { position, props } = LIGHTS[kind]
  const still = model('Caster', [STILL_X, 0.5, 0], { shape: 'box', size: 1 })
  still.components.push({ type: 'ShadowShift' })
  // It moves 4 units a second, so at FRAME it is WALK before the middle and at LATER as far past it.
  const walker = model('Walker', [-WALK - FRAME * 4 / 60, 0.5, -1.5], { shape: 'box', size: 1 })
  walker.components.push({ type: 'ShadowWalker' })
  return {
    waicaScene: 3,
    render: { space: '3d', shadows: { quality: 'medium', ...shadows }, lighting: { ambient: { intensity: 0.15 } } },
    camera: { kind: 'perspective', position: [0, 9, 10], target: [0, 0, 0], fov: 50 },
    entities: [
      { name: 'Diagnostics', components: [{ type: 'ShadowDiagnostics' }] },
      { name: 'Triangles', components: [{ type: 'ShadowTriangles' }] },
      model('Ground', [0, 0, 0], { shape: 'plane', size: 30, castShadows: false }),
      still, walker,
      model('Post', POST, { shape: 'box', size: 1 }),
      { name: 'Light', position, components: [{ type: LIGHT_TYPES[kind], props: { castShadows: true, ...props } }] },
    ],
  }
}

/** Where each shadow falls in the first capture (`Before`) and in the second (`After`): a lamp stretches it away from its foot. */
function pointsOf(kind) {
  const stretch = kind === 'sun' ? 1 : 1 / 0.85
  // Where the shadow of the post falls, and where it would with the map mirrored either way.
  const [x, near, far] = kind === 'sun' ? [POST[0], 3.5, -3.5] : [3.7, 3.8, -3]
  return {
    post: [x, 0, near], postMirroredX: [-x, 0, near], postMirroredZ: [x, 0, far],
    stillBefore: [STILL_X * stretch, 0, 1], stillAfter: [-STILL_X * stretch, 0, 1],
    walkerBefore: [-WALK * stretch, 0, -0.7], walkerAfter: [WALK * stretch, 0, -0.7],
    control: [0, 0, 2.5],
  }
}

/** The shadows are where the boxes are, and none is left where they were. */
function assertWhereTheyStand(on, off) {
  const [here, gone] = on.frame === FRAME ? ['Before', 'After'] : ['After', 'Before']
  for (const name of ['postMirroredX', 'postMirroredZ']) assertUnshadowed(on, off, name)
  const moved = ['still', 'walker'].map((name) => {
    assertUnshadowed(on, off, `${name}${gone}`)
    return [name, assertReceiverPair(on, off, `${name}${here}`).darkening]
  })
  return { ...Object.fromEntries(moved), post: assertReceiverPair(on, off, 'post').darkening }
}

const trianglesOf = (capture) => capture.snapshot.entities.find((entity) => entity.name === 'Triangles').components[0].state.frames

/**
 * With nothing on the move a frame draws what it draws with no shadows at all, so not a triangle into any map; with the
 * walker on the way it draws more than that, and fewer than a frame that draws its maps whole.
 */
function assertFewerTriangles({ on, off }) {
  const [, mixed, halted] = on.map((capture) => trianglesOf(capture).at(-1))
  const bare = trianglesOf(off[2]).at(-1)
  const whole = Math.max(...trianglesOf(on[2]))
  const counts = { bare, halted, mixed, whole }
  assert.equal(halted, bare, `a still frame must draw nothing into the maps: ${JSON.stringify(counts)}`)
  assert.ok(bare < mixed && mixed < whole, `a frame with a walker must draw it into the maps, and not the rest: ${JSON.stringify(counts)}`)
  return counts
}

async function stillAndMoving(context, kind, shadows = {}) {
  const variant = `still-${kind}${shadows.maxLights ? '-shared' : ''}`
  const { on, off } = await capturePair(context, { scene: stillScene(kind, shadows), points: pointsOf(kind), variant, frames: [FRAME, LATER, HALTED] })
  return { darkening: on.map((capture, index) => assertWhereTheyStand(capture, off[index])), triangles: assertFewerTriangles({ on, off }) }
}

/** A still caster and a moving one, before and after the still one moves and once both stand still, for each kind of light, with its own map and with a shared one. */
export async function stillCasters(context) {
  const results = {}
  for (const kind of ['sun', 'point', 'spot']) results[kind] = await stillAndMoving(context, kind)
  for (const kind of ['point', 'spot']) results[`${kind}Shared`] = await stillAndMoving(context, kind, { maxLights: 1 })
  return results
}
