// Issue #451: the ambient occlusion of a 3D scene, in the third-person leg's generated Project
// (runtime-e2e-third-person.mjs). A component written into that Project turns it on and off live, some frames after the
// first one, so a capture proves the materials take it in and out while they are being drawn; the shipped demo never
// declares it. The pixels are read on a white stage of its own, floating over the courtyard: a floor, a far wall, a
// crate and a tall figure under a full Ambient Light and a weak Sun.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { brightness, maxChannelDifference } from './runtime-e2e-lighting.mjs'
import { PARTICLE, PARTICLE_TOLERANCE, particleAt, particlePixel } from './runtime-e2e-third-person-particles.mjs'

/** Sets `game.post.ambientOcclusion` at the Simulation Steps its `plan` names; each step draws one frame. */
const SWITCH = `import { Component } from '@waica/engine'
export class OcclusionSwitch extends Component {
  static componentName = 'OcclusionSwitch'
  plan = {}
  steps = 0
  onUpdate() {
    this.steps += 1
    const next = this.plan[this.steps]
    if (next !== undefined) this.game.post.ambientOcclusion = next
  }
}
`

/** On from the fourth frame, with the engine's defaults, and off again from the eighth; every capture is of the thirteenth. */
const ON = { 4: {} }
const ON_THEN_OFF = { ...ON, 8: null }
/** What an empty block takes: the engine's AMBIENT_OCCLUSION_DEFAULTS. */
const DEFAULTS = { intensity: 1, radius: 0.5 }
const STRONGEST = { intensity: 2 }

const switchWith = (plan) => ({ name: 'Occlusion Switch', components: [{ type: 'OcclusionSwitch', props: { plan } }] })
const box = (name, position, scale) => ({ name, position, scale, components: [{ type: 'Model', props: { shape: 'box', color: 0xffffff } }] })

/** The floor's top is y 20 and the wall's face z -5; the figure stands five units before the wall. */
const STAGE = [
  { name: 'Sun', components: [{ type: 'Sun', props: { direction: [-0.5, -1, -0.35], intensity: 0.5 } }] },
  box('Floor', [0, 19.5, 0], [24, 1, 12]),
  box('Wall', [0, 23, -5.5], [24, 6, 1]),
  box('Crate', [2, 20.5, -1], [1, 1, 1]),
  box('Figure', [-2, 21.2, 0], [0.6, 2.4, 0.4]),
]
const STAGE_CAMERA = { kind: 'perspective', position: [0, 22.5, 6], target: [0, 21.8, -5], fov: 55 }

/** An opaque particle over the corner of the floor and the wall, nearer to the wall than the default radius, and a slab of its size as near to it: the slab shades the wall beside it, so a particle that cast an occlusion would too. */
const PARTICLE_AT = [0, 20.25, -4.7]
const SLAB_AT = [6.5, 20.25, -4.7]
const SLAB = box('Slab', SLAB_AT, [PARTICLE.width, PARTICLE.height, 0.02])
/** A board a light close to it draws far brighter than white, for its halo, and a light that draws the contact of the crate and the floor brighter than white too: the occlusion acts there. */
const LAMPS = [
  box('Lamp Board', [-5, 22.5, -2], [1.5, 1.5, 1.5]),
  { name: 'Lamp Light', position: [-5.55, 22.5, -0.55], components: [{ type: 'PointLight', props: { intensity: 15 } }] },
  { name: 'Contact Light', position: [2, 20.6, 0], components: [{ type: 'PointLight', props: { intensity: 2, distance: 1.5 } }] },
]
const HIGH_RANGE = { hdr: true }
const BLOOMED = { ...HIGH_RANGE, bloom: {} }

/** How much a corner and a contact must darken, summed over RGB: a margin, not a tolerance. */
const MIN_SHADE = 10
/** How much the bloom must brighten the wall over the board, summed over RGB: a margin, not a tolerance. */
const MIN_HALO = 30
/** The most a pixel the occlusion must leave alone may change, per channel. */
const OPEN_MARGIN = 3
/** The most a frame under the strongest occlusion may be darker, per channel, than one with no Ambient Light at all: both round to 8 bits. */
const AMBIENT_ONLY_TOLERANCE = 2

/** The pixels read on the stage: shaded ones, open ones, those around the figure, the particle and the slab, and the halo over the board. */
async function stagePoints(projector, view) {
  const project = await projector(view)
  // The camera sees the figure's right side, so its back edge is the silhouette: past it there is only the far wall.
  const silhouette = project([-1.7, 22, -0.2])
  const overLamp = project([-5.55, 23.25, -1.25])
  return {
    corner: project([5, 20.15, -5]),
    contact: project([2, 20, -0.35]),
    wall: project([4, 23.5, -5]),
    floor: project([4, 20, 0]),
    figure: project([-2, 22, 0.2]),
    behindFigure: { x: silhouette.x + 4, y: silhouette.y },
    particle: project(PARTICLE_AT),
    besideParticle: project([PARTICLE_AT[0] + PARTICLE.width / 2 + 0.1, PARTICLE_AT[1], PARTICLE_AT[2]]),
    besideSlab: project([SLAB_AT[0] - PARTICLE.width / 2 - 0.1, SLAB_AT[1], SLAB_AT[2]]),
    halo: { x: overLamp.x, y: overLamp.y - 10 },
  }
}

// Runs in the page: how many pixels of `left` are darker than the same ones of `right` by more than `tolerance` in some channel.
async function darkerInPage({ left, right, tolerance }) {
  const a = await globalThis.decodePng(left)
  const b = await globalThis.decodePng(right)
  let darker = 0
  for (let index = 0; index < a.data.length; index += 4) {
    if ([0, 1, 2].some((channel) => a.data[index + channel] < b.data[index + channel] - tolerance)) darker += 1
  }
  return darker
}

/** What draws the stage: `stage(name, options)` captures it with the occlusion `plan` gives each step, `post` declared, that `ambient` and `extra` entities. */
function stageOf(context, { capture, projector, shadowOff }) {
  return async (name, { plan = {}, post, ambient = 1, extra = [] } = {}) => {
    const frame = await capture(context, (scene) => {
      shadowOff(scene)
      scene.render = { ...scene.render, lighting: { ambient: { color: '#ffffff', intensity: ambient } }, post }
      scene.camera = STAGE_CAMERA
      scene.entities = [...STAGE, switchWith(plan), ...extra]
      scene.ui = []
    }, (view) => stagePoints(projector, view))
    await context.keep(`occlusion-${name}`, frame.image)
    return frame
  }
}

/** On, it darkens the corner and the contact and leaves the open surfaces; declared, it draws what it does live; off again, what it drew before. */
async function assertShades({ inspector }, stage) {
  const never = await stage('never')
  const on = await stage('on', { plan: ON })
  const declared = await stage('declared', { post: { ambientOcclusion: {} } })
  const off = await stage('off-again', { plan: ON_THEN_OFF })
  const shadeOf = (point) => brightness(never.samples[point]) - brightness(on.samples[point])
  const measured = {
    corner: shadeOf('corner'), contact: shadeOf('contact'),
    open: Object.fromEntries(['wall', 'floor', 'figure', 'behindFigure'].map((point) => [point, maxChannelDifference(never.samples[point], on.samples[point])])),
    declaredDiffering: (await inspector.compare(declared.image, on.image)).differing,
    offDiffering: (await inspector.compare(off.image, never.image)).differing,
    never: never.samples, on: on.samples,
  }
  const detail = JSON.stringify(measured)
  assert.ok(measured.corner >= MIN_SHADE, `the corner of the wall and the floor must get darker; ${detail}`)
  assert.ok(measured.contact >= MIN_SHADE, `the floor where the crate touches it must get darker; ${detail}`)
  for (const [point, difference] of Object.entries(measured.open)) assert.ok(difference <= OPEN_MARGIN, `${point} must stay as it was; ${detail}`)
  assert.equal(measured.declaredDiffering, 0, `two runs, one declaring it and one turning it on live, must draw the same frame; ${detail}`)
  assert.equal(measured.offDiffering, 0, `off again, the frame must be the one of a scene that never had it; ${detail}`)
  assert.deepEqual(on.snapshot.post, { vignette: null, colorGrade: null, hdr: false, bloom: null, ambientOcclusion: DEFAULTS, exposure: 1, gamma: 1 })
  assert.equal(off.snapshot.post.ambientOcclusion, null)
  return { on, measured }
}

/** Over a shaded corner a particle keeps its color, and the wall beside it shows the shade it has without the particle: it casts none, where a slab does. */
async function assertParticle(on, stage) {
  const { samples } = await stage('particle', { plan: ON, extra: [particleAt('Particle', PARTICLE_AT), SLAB] })
  const measured = {
    color: maxChannelDifference(samples.particle, particlePixel(PARTICLE.color)),
    beside: maxChannelDifference(samples.besideParticle, on.samples.besideParticle),
    besideSlab: brightness(on.samples.besideSlab) - brightness(samples.besideSlab),
    on: on.samples, samples,
  }
  const detail = JSON.stringify(measured)
  assert.ok(measured.color <= PARTICLE_TOLERANCE, `the shade behind a particle must not show through it; ${detail}`)
  assert.ok(measured.besideSlab >= MIN_SHADE, `the slab must shade the wall beside it, or the particle proves nothing; ${detail}`)
  assert.ok(measured.beside <= OPEN_MARGIN, `a particle must cast no occlusion; ${detail}`)
  return measured
}

/**
 * In high dynamic range with a bloom the strongest occlusion still darkens the corner, and leaves two things as they
 * were: the halo over the board, and the contact, which assertShades saw it darken, once a light draws it above white.
 * Without them it takes no more than the Ambient Light away.
 */
async function assertKeepsLight({ inspector }, on, stage) {
  const plain = await stage('bloom-none', { post: HIGH_RANGE, extra: LAMPS })
  const bright = await stage('bloom-never', { post: BLOOMED, extra: LAMPS })
  const shaded = await stage('bloom-on', { post: BLOOMED, extra: LAMPS, plan: { 4: STRONGEST } })
  const strongest = await stage('strongest', { post: { ambientOcclusion: STRONGEST } })
  const sunOnly = await stage('no-ambient', { ambient: 0 })
  const measured = {
    haloGain: brightness(bright.samples.halo) - brightness(plain.samples.halo),
    bloomedCorner: brightness(bright.samples.corner) - brightness(shaded.samples.corner),
    litContact: maxChannelDifference(bright.samples.contact, shaded.samples.contact),
    halo: maxChannelDifference(bright.samples.halo, shaded.samples.halo),
    strongerCorner: brightness(on.samples.corner) - brightness(strongest.samples.corner),
    darkerThanSunAlone: await inspector.evaluate(darkerInPage, { left: strongest.image, right: sunOnly.image, tolerance: AMBIENT_ONLY_TOLERANCE }),
    plain: plain.samples, bright: bright.samples, shaded: shaded.samples, strongest: strongest.samples, sunOnly: sunOnly.samples,
  }
  const detail = JSON.stringify(measured)
  assert.ok(measured.haloGain >= MIN_HALO, `the board must spread a halo, or keeping it proves nothing; ${detail}`)
  assert.ok(measured.bloomedCorner >= MIN_SHADE, `the corner must get darker with hdr and bloom on too; ${detail}`)
  assert.ok(measured.litContact <= OPEN_MARGIN, `a contact lit above white must not be darkened; ${detail}`)
  assert.ok(measured.halo <= OPEN_MARGIN, `the halo of a light above white must not be darkened; ${detail}`)
  assert.ok(measured.strongerCorner > 0, `an intensity of 2 must darken the corner more than 1; ${detail}`)
  assert.equal(measured.darkerThanSunAlone, 0, `the occlusion must darken only the Ambient Light, so no pixel goes under the Sun's own light; ${detail}`)
  return measured
}

/** The ambient occlusion on the stage, and once over the demo as it ships, for a person to look at. The helpers are the third-person leg's own. */
export async function assertOcclusion(context, helpers) {
  const components = path.join(context.project, 'src/components')
  await mkdir(components, { recursive: true })
  await writeFile(path.join(components, 'occlusion-switch.ts'), SWITCH)
  const stage = stageOf(context, helpers)
  const { on, measured } = await assertShades(context, stage)
  const particle = await assertParticle(on, stage)
  const light = await assertKeepsLight(context, on, stage)
  const demo = await helpers.capture(context, (scene) => scene.entities.push(switchWith(ON)))
  await context.keep('occlusion-demo', demo.image)
  assert.deepEqual(demo.snapshot.post.ambientOcclusion, DEFAULTS)
  return { ...measured, particle, light }
}
