// The light of the shipped torches on the floor with shadows on, in the third-person leg (runtime-e2e-third-person.mjs).
// The courtyard lets two lights cast at once (issue #458). From where the Player stands they are the spot and a torch
// behind the camera, so the pool this reads, under the north-west torch, would be lit without any shadow map. Both
// captures let four lights cast and take the spot out: every torch has a turn, and the pool is lit through a shared map.
import assert from 'node:assert/strict'
import { brightness, maxChannelDifference } from './runtime-e2e-lighting.mjs'

export const warmth = (pixel) => pixel[0] - pixel[2]

export const torchesOff = (scene) => {
  for (const entity of scene.entities.filter((candidate) => candidate.prefab === 'tiles/torch')) {
    entity.overrides = { ...entity.overrides, PointLight: { ...entity.overrides?.PointLight, intensity: 0 } }
  }
}

const everyTorchCasts = (scene) => {
  scene.render.shadows.maxLights = 4
  scene.entities.find((entity) => entity.name === 'Courtyard Spot').components[0].props.castShadows = false
}

/** Additional shadows-on oracle; the legacy Shadows Off thresholds stay unchanged. */
export function assertShippedTorchContribution(lit, dark) {
  const warmthGain = warmth(lit.shippedPool) - warmth(dark.shippedPool)
  const brightnessGain = brightness(lit.shippedPool) - brightness(dark.shippedPool)
  const controlDelta = maxChannelDifference(lit.shippedControl, dark.shippedControl)
  const measured = { warmthGain, brightnessGain, controlDelta, lit, dark }
  // WebGL2 measured 30 warmth / 53 brightness, with no distant-control change.
  assert.ok(warmthGain >= 15, `shipped shadows-on torches must warm the visible floor; ${JSON.stringify(measured)}`)
  assert.ok(brightnessGain >= 25, `shipped shadows-on torches must brighten the visible floor; ${JSON.stringify(measured)}`)
  assert.ok(controlDelta <= 2, `torches must not change the floor beyond their reach; ${JSON.stringify(measured)}`)
  return { warmthGain, brightnessGain, controlDelta }
}

function assertMatchedTorchFrames(lit, dark, frame) {
  assert.equal(lit.snapshot.frame, frame)
  assert.equal(dark.snapshot.frame, frame)
  assert.equal(lit.snapshot.mode, 'paused')
  assert.equal(dark.snapshot.mode, 'paused')
  assert.deepEqual(dark.snapshot.view, lit.snapshot.view, 'torch variants must use the same camera')
  assert.deepEqual(dark.points, lit.points, 'torch variants must sample the same projected floor points')
  assert.notEqual(lit.snapshot.lighting.shadows.quality, 'off', 'the additional oracle must cover shipped shadows On')
  // A torch that gives no light takes no shadow turn, so `casting` goes with the intensity; both are checked below.
  const withoutIntensity = (lighting) => ({ ...lighting, pointLights: lighting.pointLights.map((light) => ({ ...light, intensity: undefined, shadows: { ...light.shadows, casting: undefined } })) })
  assert.deepEqual(withoutIntensity(dark.snapshot.lighting), withoutIntensity(lit.snapshot.lighting), 'only torch intensity may change, not shadows or other lighting')
  const models = (snapshot) => snapshot.entities.map(({ name, transform, components }) => ({ name, transform, models: components.filter(({ type }) => type === 'Model') }))
  assert.deepEqual(models(dark.snapshot), models(lit.snapshot), 'geometry and Model participation flags must stay unchanged')
  const torches = ({ snapshot }) => snapshot.lighting.pointLights.map(({ intensity, shadows }) => ({ shines: intensity > 0, enabled: shadows.enabled, casting: shadows.casting }))
  assert.deepEqual(torches(lit), Array(4).fill({ shines: true, enabled: true, casting: true }), 'each lit torch must cast, or the pool proves nothing about its shadow map')
  assert.deepEqual(torches(dark), Array(4).fill({ shines: false, enabled: true, casting: false }), 'a torch that gives no light must take no shadow turn')
}

/** The pool with the torches on and off. `capture` and the frame it stops at are the third-person leg's own. */
export async function assertShippedTorches(context, { capture, frame }) {
  const lit = await capture(context, everyTorchCasts)
  await context.keep('shipped-torches-on', lit.image)
  const dark = await capture(context, (scene) => [everyTorchCasts, torchesOff].forEach((edit) => edit(scene)))
  await context.keep('shipped-torches-off', dark.image)
  assertMatchedTorchFrames(lit, dark, frame)
  return {
    ...assertShippedTorchContribution(lit.samples, dark.samples),
    frame, view: lit.snapshot.view, shadows: lit.snapshot.lighting.shadows,
    points: { pool: lit.points.shippedPool, control: lit.points.shippedControl },
    samples: { lit: lit.samples, dark: dark.samples },
  }
}
