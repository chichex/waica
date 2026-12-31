// Issue #476: the fog of a 3D scene, in the third-person leg's generated Project (runtime-e2e-third-person.mjs). A
// component written into that Project turns it on, off and into the other kind live, some frames after the first one, so
// a capture proves the materials take it in and out while they are being drawn; the shipped demo never declares it. The
// pixels are read on a white stage of its own, floating over the courtyard under a full Ambient Light: a box near the
// camera, a wall far from it on a floor, and two particles as far, over the sky, one of them additive.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { brightness, maxChannelDifference } from './runtime-e2e-lighting.mjs'
import { PARTICLE, PARTICLE_TOLERANCE, particleAt, particlePixel } from './runtime-e2e-third-person-particles.mjs'

/** Sets `game.lighting.fog` at the Simulation Steps its `plan` names; each step draws one frame. */
const SWITCH = `import { Component } from '@waica/engine'
export class FogSwitch extends Component {
  static componentName = 'FogSwitch'
  plan = {}
  steps = 0
  onUpdate() {
    this.steps += 1
    const next = this.plan[this.steps]
    if (next !== undefined) this.game.lighting.fog = next
  }
}
`

/** Clear up to 10 units from the camera and full from 25 on, in a color nothing else on the stage has. */
const FOG = { kind: 'linear', color: '#c04020', near: 10, far: 25 }
const FOG_PIXEL = [0xc0, 0x40, 0x20]
/** At the 28 units of the particles and the 30 of the wall it covers everything, and at the 4.5 of the box about a third of it. */
const EXPONENTIAL = { kind: 'exponential', density: 0.15 }
/** On from the fourth frame, and off or of the other kind from the eighth; every capture is of the thirteenth. */
const ON_THEN_OFF = { 4: FOG, 8: null }
const ON_THEN_EXPONENTIAL = { 4: FOG, 8: EXPONENTIAL }

const switchWith = (plan) => ({ name: 'Fog Switch', components: [{ type: 'FogSwitch', props: { plan } }] })
const box = (name, position, scale) => ({ name, position, scale, components: [{ type: 'Model', props: { shape: 'box', color: 0xffffff } }] })

const STAGE_CAMERA = { kind: 'perspective', position: [0, 22, 6], target: [0, 22, 0], fov: 55 }
const PLAIN_AT = [-6, 28, -22]
const ADDITIVE_AT = [6, 28, -22]
/** The floor's top is y 20 and the wall's face z -24, 30 units from the camera; the box's face is 4.5 from it. */
const STAGE = [
  box('Floor', [0, 19.5, -10], [40, 1, 30]),
  box('Wall', [0, 21.5, -24.5], [40, 3, 1]),
  box('Near Box', [-1.5, 22, 1], [1, 1, 1]),
  particleAt('Plain Particle', PLAIN_AT),
  particleAt('Additive Particle', ADDITIVE_AT, { blend: 'additive' }),
]
/** Wide enough for the corner of the wall and the floor to show its shade from 30 units away. */
const OCCLUSION = { intensity: 2, radius: 3 }

/** The most two pixels that must be the same color may differ, per channel: both round to 8 bits. */
const TOLERANCE = 2
/** How far apart, in some channel, two pixels that must differ have to be: a margin, not a tolerance. */
const MIN_APART = 15
/** How much the occlusion must darken the corner without a fog, summed over RGB: a margin, not a tolerance. */
const MIN_SHADE = 10

async function stagePoints(projector, view) {
  const project = await projector(view)
  return {
    near: project([-1.5, 22, 1.5]),
    far: project([5, 22, -24]),
    corner: project([8, 20.4, -24]),
    plain: project(PLAIN_AT),
    additive: project(ADDITIVE_AT),
    sky: project([0, 30, -22]),
  }
}

/** What draws the stage: `stage(name, options)` captures it with the `fog` and the `post` declared, or the fog that `plan` gives each step. */
function stageOf(context, { capture, projector, shadowOff }) {
  return async (name, { fog, post, plan = {} } = {}) => {
    const frame = await capture(context, (scene) => {
      shadowOff(scene)
      scene.render = { ...scene.render, lighting: { ambient: { color: '#ffffff', intensity: 1 }, fog }, post }
      scene.camera = STAGE_CAMERA
      scene.entities = [...STAGE, switchWith(plan)]
      scene.ui = []
    }, (view) => stagePoints(projector, view))
    await context.keep(`fog-${name}`, frame.image)
    return frame
  }
}

/** What far things show is the fog's color, but an additive particle, which shows the sky behind it; what is near does not change. */
function assertFar(never, foggy, detail) {
  for (const point of ['far', 'corner', 'plain']) {
    assert.ok(maxChannelDifference(foggy.samples[point], FOG_PIXEL) <= TOLERANCE, `${point} must have the fog's color; ${detail}`)
  }
  assert.ok(maxChannelDifference(foggy.samples.additive, never.samples.sky) <= TOLERANCE, `a far additive particle must add nothing; ${detail}`)
  assert.ok(maxChannelDifference(foggy.samples.sky, never.samples.sky) <= TOLERANCE, `the background must stay as it was; ${detail}`)
}

/** Declared, off again live and exponential live, over the stage that never had a fog. */
async function assertFades({ inspector }, never, stage) {
  const on = await stage('on', { fog: FOG })
  const off = await stage('off-again', { plan: ON_THEN_OFF })
  const exponential = await stage('exponential', { plan: ON_THEN_EXPONENTIAL })
  const measured = {
    offDiffering: (await inspector.compare(off.image, never.image)).differing,
    never: never.samples, on: on.samples, exponential: exponential.samples,
  }
  const detail = JSON.stringify(measured)
  assert.ok(maxChannelDifference(never.samples.far, never.samples.sky) >= MIN_APART, `the wall must show without a fog, or fading it proves nothing; ${detail}`)
  assert.ok(maxChannelDifference(never.samples.additive, never.samples.sky) >= MIN_APART, `the additive particle must show without a fog, or fading it proves nothing; ${detail}`)
  assert.ok(maxChannelDifference(never.samples.plain, particlePixel(PARTICLE.color)) <= PARTICLE_TOLERANCE, `the plain particle must show its color without a fog; ${detail}`)
  assertFar(never, on, detail)
  assertFar(never, exponential, detail)
  assert.ok(maxChannelDifference(on.samples.near, never.samples.near) <= TOLERANCE, `the near box must stay as it was; ${detail}`)
  assert.ok(maxChannelDifference(exponential.samples.near, never.samples.near) >= MIN_APART, `an exponential fog must reach the near box too; ${detail}`)
  assert.equal(measured.offDiffering, 0, `off again, the frame must be the one of a scene that never had it; ${detail}`)
  assert.deepEqual(
    [never, on, off, exponential].map(({ snapshot }) => snapshot.lighting.fog),
    [null, FOG, null, { ...EXPONENTIAL, color: FOG.color }],
  )
  return measured
}

/** Without a color of its own, the far wall is the background beside it: straight on the canvas, in high dynamic range and with a bloom. */
async function assertHorizon(stage) {
  const { near, far } = FOG
  const measured = {}
  for (const [name, post] of Object.entries({ canvas: undefined, hdr: { hdr: true }, bloom: { hdr: true, bloom: {} } })) {
    const { samples } = await stage(`background-${name}`, { fog: { near, far }, post })
    measured[name] = samples
    for (const point of ['far', 'corner', 'plain', 'additive']) {
      assert.ok(maxChannelDifference(samples[point], samples.sky) <= TOLERANCE, `${point} must be the background (${name}); ${JSON.stringify(samples)}`)
    }
  }
  return measured
}

/** The shade of a corner fades with the fog: where it is full, none is drawn over it. */
async function assertShadeFades(never, stage) {
  const post = { ambientOcclusion: OCCLUSION }
  const shaded = await stage('occlusion', { post })
  const foggy = await stage('occlusion-on', { fog: FOG, post })
  const measured = { shade: brightness(never.samples.corner) - brightness(shaded.samples.corner), shaded: shaded.samples, foggy: foggy.samples }
  const detail = JSON.stringify(measured)
  assert.ok(measured.shade >= MIN_SHADE, `the corner must be shaded without a fog, or fading it proves nothing; ${detail}`)
  assertFar(never, foggy, detail)
  return measured
}

/** The fog on the stage. The helpers are the third-person leg's own. */
export async function assertFog(context, helpers) {
  const components = path.join(context.project, 'src/components')
  await mkdir(components, { recursive: true })
  await writeFile(path.join(components, 'fog-switch.ts'), SWITCH)
  const stage = stageOf(context, helpers)
  const never = await stage('never')
  return { ...await assertFades(context, never, stage), horizon: await assertHorizon(stage), occlusion: await assertShadeFades(never, stage) }
}
