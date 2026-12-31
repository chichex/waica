import assert from 'node:assert/strict'
import { maxChannelDifference } from './runtime-e2e-lighting.mjs'

/** Issue #440: a still, opaque particle above the walls, where only the sky is behind it, and a second one that COVER hides from the first camera. */
export const PARTICLE = { position: [0, 6, 0], width: 2, height: 1, color: 0x408020 }
const COVERED_PARTICLE = [3, 6, 0]
const COVER = { name: 'Cover', position: [2, 6, 2], components: [{ type: 'Model', props: { shape: 'box', color: 0xff0000, size: 1 } }] }
/** Two cameras a quarter turn apart, each with the world direction of its right. */
const PARTICLE_VIEWS = { front: { camera: [0, 6, 6], right: [1, 0, 0] }, side: { camera: [-6, 6, 0], right: [0, 0, 1] } }
const PARTICLE_SIDES = { left: [-1, 0], right: [1, 0], top: [0, 1], bottom: [0, -1] }
export const PARTICLE_TOLERANCE = 4

/** What a particle color looks like on the canvas: like a 2D emitter's, it is written as a linear value, which the output encodes to sRGB. */
export const particlePixel = (color) => [color >> 16, (color >> 8) & 0xff, color & 0xff].map((byte) => Math.round(255 * (1.055 * (byte / 255) ** (1 / 2.4) - 0.055)))

/** An emitter of one still, opaque particle at `position`. */
export const particleAt = (name, position) => {
  const { width, height, color } = PARTICLE
  const props = { rate: 60, capacity: 1, overflow: 'drop-new', lifetime: 60, width, height, startColor: color, endColor: color, endAlpha: 1 }
  return { name, position, components: [{ type: 'ParticleEmitter3D', props }] }
}

/** The particle's centre, a point within each of its edges and one past each, as a camera with that `right` sees them, and the hidden one's centre. */
async function particlePoints(projector, view, right) {
  const project = await projector(view)
  const at = (across, up) => project([0, 1, 2].map((axis) => PARTICLE.position[axis] + right[axis] * across * PARTICLE.width / 2 + (axis === 1 ? up * PARTICLE.height / 2 : 0)))
  const edges = (reach) => Object.entries(PARTICLE_SIDES).map(([side, [across, up]]) => [side, at(across * reach, up * reach)])
  const named = (where, points) => points.map(([side, point]) => [`${where}-${side}`, point])
  return Object.fromEntries([['in-centre', at(0, 0)], ...named('in', edges(0.85)), ...named('out', edges(1.2)), ['covered', project(COVERED_PARTICLE)]])
}

/** Issue #440: a particle shows at its size and color from both cameras, so it faces each, and an object in front hides one that is still alive. The helpers are the third-person leg's own. */
export async function assertParticles(context, { capture, projector, shadowOff }) {
  const samples = {}
  for (const [name, { camera, right }] of Object.entries(PARTICLE_VIEWS)) {
    const frame = await capture(context, (scene) => {
      shadowOff(scene)
      scene.camera = { kind: 'perspective', position: camera, target: PARTICLE.position, fov: 55 }
      scene.entities.push(particleAt('Particle', PARTICLE.position), particleAt('Covered Particle', COVERED_PARTICLE), COVER)
    }, (view) => particlePoints(projector, view, right))
    await context.keep(`particle-${name}`, frame.image)
    samples[name] = frame.samples
    const active = frame.snapshot.entities.flatMap(({ components }) => components.filter(({ type }) => type === 'ParticleEmitter3D').map(({ state }) => state.active))
    assert.deepEqual(active, [1, 1], 'each emitter must hold its one particle, the hidden one too')
    for (const [point, pixel] of Object.entries(frame.samples).filter(([key]) => key !== 'covered')) {
      const difference = maxChannelDifference(pixel, particlePixel(PARTICLE.color))
      const isRight = point.startsWith('in-') ? difference <= PARTICLE_TOLERANCE : difference > 10 * PARTICLE_TOLERANCE
      assert.ok(isRight, `the particle must face the ${name} camera at its size and color, and ${point} does not show it; ${JSON.stringify(frame.samples)}`)
    }
  }
  const [r, g, b] = samples.front.covered
  assert.ok(r > 100 && g < 60 && b < 60, `the box in front must hide the particle behind it; ${JSON.stringify(samples.front)}`)
  return samples
}
