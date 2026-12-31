// Issue #481: the sky of a 3D scene, in the third-person leg's generated Project (runtime-e2e-third-person.mjs). A
// component written into that Project takes one state after another, in one Run Session: where the camera looks, the sky
// `game.lighting` has and the exposure. The images are small ones of plain colors, one for each direction, so each pixel
// tells which part of which image it shows. The shipped demo never declares a sky.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { maxChannelDifference, samplesInPage } from './runtime-e2e-lighting.mjs'
import { columnsPng } from './runtime-e2e-png.mjs'
import { withSession } from './runtime-e2e-third-person-play.mjs'

/** Takes one of its `states` every second Simulation Step: the step in between draws it with the images it asked for. */
const PROBE = `import { Component } from '@waica/engine'
export class SkyProbe extends Component {
  static componentName = 'SkyProbe'
  states = []
  steps = 0
  onUpdate() {
    const { from, toward, sky, exposure } = this.states[this.steps / 2] ?? {}
    this.steps += 1
    const { camera, lighting, post } = this.game
    const { position } = camera
    if (from) position.set(from[0], from[1], from[2])
    if (toward) camera.lookAt(position.x + toward[0], position.y + toward[1], position.z + toward[2])
    if (sky !== undefined) lighting.sky = sky
    if (exposure !== undefined) post.exposure = exposure
  }
}
`

/** Where the camera looks, from its own place. Straight up and down it leans a little, for it to have an up of its own. */
const TOWARD = { '+x': [10, 0, 0], '-x': [-10, 0, 0], '+y': [0, 10, -1], '-y': [0, -10, -1], '+z': [0, 0, 10], '-z': [0, 0, -10] }

/** What an equirectangular image shows in each direction, from its left end on: a band around the direction, a quarter wide. No channel is 0 or 255. */
const BANDS = { '-x': [200, 60, 60], '-z': [60, 180, 70], '+x': [70, 80, 200], '+z': [190, 170, 50] }
const BANDS_IMAGE = 'src/art/sky-bands.png'
const MOON = [120, 60, 140]
const MOON_IMAGE = 'src/art/sky-moon.png'
/** The six images of a cube map, in the order of `faces`. */
const FACES = { px: [210, 90, 40], nx: [40, 150, 160], py: [150, 60, 170], ny: [90, 110, 50], pz: [60, 90, 140], nz: [170, 140, 110] }
const FACE_IMAGES = Object.keys(FACES).map((face) => `src/art/sky-${face}.png`)
/** The image seen in each direction: three mirrors x, so a cube map made for any engine shows unmirrored (ADR 0077). */
const FACE_SEEN = { '+x': 'nx', '-x': 'px', '+y': 'py', '-y': 'ny', '+z': 'pz', '-z': 'nz' }

/** Above the wall, where only the sky is behind, and the middle of the wall. */
const POINTS = { sky: { x: 320, y: 60 }, wall: { x: 320, y: 180 } }
const WALL = { name: 'Wall', position: [0, 0, -30], scale: [6, 6, 1], components: [{ type: 'Model', props: { shape: 'box', color: 0xffffff } }] }
/** Full before the wall, and with the background's color. */
const FOG = { near: 10, far: 25 }

/** The most two pixels that must be the same color may differ, per channel: both round to 8 bits. */
const TOLERANCE = 2
/** How far apart, in some channel, two pixels that must differ have to be: a margin, not a tolerance. */
const MIN_APART = 15

async function prepare(project) {
  await mkdir(path.join(project, 'src/components'), { recursive: true })
  await writeFile(path.join(project, 'src/components/sky-probe.ts'), PROBE)
  await mkdir(path.join(project, 'src/art'), { recursive: true })
  const wide = { width: 64, height: 32 }
  const bands = Object.values(BANDS)
  const images = [
    // The first band is half at each end of the image, which meet.
    [BANDS_IMAGE, columnsPng(wide, (x) => bands[Math.floor(((x + 8) % 64) / 16)])],
    [MOON_IMAGE, columnsPng(wide, () => MOON)],
    ...Object.values(FACES).map((color, side) => [FACE_IMAGES[side], columnsPng({ width: 16, height: 16 }, () => color)]),
  ]
  for (const [file, png] of images) await writeFile(path.join(project, file), png)
}

/** One Run Session over a scene with nothing but `entities`, stepped through the `states` by their name: the frame and the pixels of each. */
function visit(context, name, { lighting = {}, post, entities = [], states }) {
  const stage = (scene) => {
    scene.render = { space: '3d', lighting: { ambient: { color: '#ffffff', intensity: 1 }, ...lighting }, post }
    scene.camera = { kind: 'perspective', position: [0, 0, 0], target: TOWARD['-z'], fov: 55 }
    scene.entities = [...entities, { name: 'Sky Probe', components: [{ type: 'SkyProbe', props: { states: Object.values(states) } }] }]
    scene.ui = []
  }
  return withSession(context, stage, async ({ control, screenshot }) => {
    const frames = {}
    for (const state of Object.keys(states)) {
      await control('step', { frames: 1 })
      // A screenshot waits for the images the state asked for, but draws no frame: the next step does.
      await screenshot()
      await control('step', { frames: 1 })
      const image = await screenshot()
      await context.keep(`sky-${name}-${state}`, image)
      frames[state] = { image, ...await context.inspector.evaluate(samplesInPage, { base64: image, points: POINTS }) }
    }
    return frames
  })
}

const pixelsOf = (frames) => Object.fromEntries(Object.entries(frames).map(([state, { sky, wall }]) => [state, { sky, wall }]))
const isDarker = (pixel, than) => [0, 1, 2].every((channel) => pixel[channel] < than[channel])

/** Every state of the sky alone, with the color it must show where the image says it, straight on the canvas. */
const ALONE = {
  ahead: { toward: TOWARD['-z'], shows: BANDS['-z'] },
  right: { toward: TOWARD['+x'], shows: BANDS['+x'] },
  behind: { toward: TOWARD['+z'], shows: BANDS['+z'] },
  left: { toward: TOWARD['-x'], shows: BANDS['-x'] },
  moved: { from: [40, -7, 25], toward: TOWARD['-z'], shows: BANDS['-z'] },
  turned: { sky: { rotation: 90 }, shows: BANDS['+x'] },
  dimmed: { sky: { rotation: 0, intensity: 0.4 } },
  brighter: { sky: { intensity: 2 } },
  'another-image': { sky: { image: MOON_IMAGE, intensity: 1 }, shows: MOON },
  ...Object.fromEntries(Object.entries(FACE_SEEN).map(([direction, face]) =>
    [`cube${direction}`, { sky: { faces: FACE_IMAGES }, toward: TOWARD[direction], shows: FACES[face] }])),
  'cube-turned': { sky: { rotation: 90 }, shows: FACES[FACE_SEEN['+x']] },
  'cube-dimmed': { sky: { rotation: 0, intensity: 0.4 } },
}

/** It turns with the camera and not with its place, and its image, its rotation and its intensity change live. */
async function assertAlone(context) {
  const states = Object.fromEntries(Object.entries(ALONE).map(([state, { from, toward, sky }]) => [state, { from, toward, sky }]))
  const frames = await visit(context, 'alone', { lighting: { sky: { image: BANDS_IMAGE } }, states })
  const measured = pixelsOf(frames)
  const detail = JSON.stringify(measured)
  for (const [state, { shows }] of Object.entries(ALONE)) {
    if (shows) assert.ok(maxChannelDifference(frames[state].sky, shows) <= TOLERANCE, `${state} must show ${JSON.stringify(shows)}; ${detail}`)
  }
  assert.ok(isDarker(frames.dimmed.sky, frames.ahead.sky), `an intensity under 1 must darken it; ${detail}`)
  assert.ok(isDarker(frames.ahead.sky, frames.brighter.sky), `an intensity over 1 must brighten it; ${detail}`)
  assert.ok(isDarker(frames['cube-dimmed'].sky, frames['cube-z'].sky), `an intensity under 1 must darken a cube map; ${detail}`)
  return measured
}

/** Behind a wall that a fog covers whole: the fog leaves the sky as it is, the exposure does not, and without it the background color is back. */
async function assertBehind(context, name, post) {
  const frames = await visit(context, name, {
    lighting: { sky: { image: BANDS_IMAGE }, fog: FOG },
    post,
    entities: [WALL],
    states: { ahead: {}, right: { toward: TOWARD['+x'] }, exposed: { toward: TOWARD['-z'], exposure: 0.5 }, off: { sky: null, exposure: 1 } },
  })
  const { ahead, right, exposed, off } = frames
  const detail = JSON.stringify(pixelsOf(frames))
  assert.ok(maxChannelDifference(ahead.sky, off.sky) >= MIN_APART, `the sky must show in place of the background (${name}); ${detail}`)
  assert.ok(maxChannelDifference(ahead.sky, right.sky) >= MIN_APART, `the sky must turn with the camera (${name}); ${detail}`)
  assert.ok(isDarker(exposed.sky, ahead.sky), `half the exposure must darken the sky (${name}); ${detail}`)
  for (const wall of [ahead.wall, off.wall]) {
    assert.ok(maxChannelDifference(wall, off.sky) <= TOLERANCE, `a fog with no color must keep the background's under a sky (${name}); ${detail}`)
  }
  return frames
}

/** The sky in the generated Project; `context` is the third-person leg's own. */
export async function assertSky(context) {
  await prepare(context.project)
  const alone = await assertAlone(context)
  const plain = await assertBehind(context, 'plain')
  assert.ok(maxChannelDifference(plain.ahead.sky, BANDS['-z']) <= TOLERANCE, `the fog must leave the sky's own color; ${JSON.stringify(pixelsOf(plain))}`)
  const hdr = await assertBehind(context, 'hdr', { hdr: true })
  const { never } = await visit(context, 'without', { lighting: { fog: FOG }, entities: [WALL], states: { never: {} } })
  const { differing } = await context.inspector.compare(plain.off.image, never.image)
  assert.equal(differing, 0, 'off again, the frame must be the one of a scene that never had a sky')
  return { alone, plain: pixelsOf(plain), hdr: pixelsOf(hdr) }
}
