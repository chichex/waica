// Issue #507: use a temporary 3D room in the third-person Project to compare the same edges with and without blur.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { brightness } from './runtime-e2e-lighting.mjs'
import { columnsPng } from './runtime-e2e-png.mjs'

const SKY = 'src/art/focus-stripes.png'
const FOV = 55
const ROW = 160
const FOCUS = 10
const SILHOUETTE = { x: 118, y: 74 }
const NEAR_SILHOUETTE = { x: 236, y: 74 }
const STRIP = { x: 448, y: 74 }
const EDGES = { near: [95, 7], focus: [245, FOCUS], middle: [392, 12.5], far: [542, 22] }
const EFFECTS = { hdr: true, bloom: {}, ambientOcclusion: {} }

const box = (name, { position, scale }, color) => ({ name, position, scale, components: [{ type: 'Model', props: { shape: 'box', color } }] })

/** A board specified in screen pixels, with its front face at `depth`. */
function board(name, { x, y, depth, width, height }, color) {
  const unit = 2 * Math.tan(FOV * Math.PI / 360) * depth / 360
  const position = [(x - 320) * unit, (180 - y) * unit, -depth - 0.05]
  return box(name, { position, scale: [width * unit, height * unit, 0.1] }, color)
}

/** Coplanar edges measure the growth of the blur; the silhouette and strip also exercise depth discontinuities. */
function edgePanels() {
  return Object.entries(EDGES).flatMap(([name, [edge, depth]]) => [-1, 1].map((side) =>
    board(`${name} ${side}`, { x: edge + side * 30, y: ROW, depth, width: 60, height: 95 }, side < 0 ? 0x111111 : 0xffffff)))
}

function isolatedEdges() {
  return [
    board('Silhouette', { ...SILHOUETTE, x: SILHOUETTE.x + 20, depth: FOCUS, width: 40, height: 48 }, 0xcccccc),
    board('Silhouette backing', { ...SILHOUETTE, depth: 26, width: 124, height: 64 }, 0x151515),
    board('Defocused post', { ...NEAR_SILHOUETTE, x: NEAR_SILHOUETTE.x + 15, depth: 5, width: 30, height: 48 }, 0xcccccc),
    board('Focused backing', { ...NEAR_SILHOUETTE, depth: FOCUS, width: 100, height: 64 }, 0x151515),
    board('Thin strip', { ...STRIP, depth: 22, width: 2, height: 50 }, 0xcccccc),
    board('Strip backing', { ...STRIP, depth: 22.2, width: 100, height: 64 }, 0x151515),
  ]
}

function focusRoom(scene, post) {
  scene.render = {
    space: '3d', shadows: { quality: 'off' }, post,
    lighting: { sky: { image: SKY }, fog: { near: 15, far: 65, color: '#222222' } },
  }
  scene.camera = { kind: 'perspective', position: [0, 0, 0], target: [0, 0, -FOCUS], fov: FOV }
  scene.entities = [
    ...edgePanels(),
    ...isolatedEdges(),
    box('Floor', { position: [0, -3, -14], scale: [35, 0.2, 24] }, 0x505050),
    { name: 'Key', components: [{ type: 'Sun', props: { intensity: 1.5, direction: [0, -0.5, -1] } }] },
  ]
  scene.ui = []
}

const edgeAt = (name, { x, y }, gap) => [
  [`${name}-dark`, { x: x - gap, y }], [`${name}-light`, { x: x + gap - 1, y }],
]

function points() {
  const edges = Object.entries(EDGES).flatMap(([name, [x]]) => edgeAt(name, { x, y: ROW }, name === 'focus' ? 1 : 4))
  const sky = Array.from({ length: 64 }, (_, index) => [`sky${index}`, { x: 288 + index, y: 44 }])
  const strip = Array.from({ length: 21 }, (_, index) => [`strip${index}`, { x: STRIP.x - 1 + index - 10, y: STRIP.y }])
  return Object.fromEntries([
    ...edges, ...edgeAt('silhouette', SILHOUETTE, 1), ...edgeAt('near-silhouette', NEAR_SILHOUETTE, 1),
    ...edgeAt('far-adjacent', { x: EDGES.far[0], y: ROW }, 1),
    ...strip, ...sky, ['white', { x: EDGES.focus[0] + 24, y: ROW }],
  ])
}

const contrast = ({ samples }, edge) => brightness(samples[`${edge}-light`]) - brightness(samples[`${edge}-dark`])

/** Mean contrast of neighbouring sky pixels: the sky itself has fine detail, not just a silhouette to blur against. */
function skyDetail({ samples }) {
  const levels = Array.from({ length: 64 }, (_, index) => brightness(samples[`sky${index}`]))
  return levels.slice(1).reduce((sum, level, index) => sum + Math.abs(level - levels[index]), 0) / 63
}

function assertEdges(plain, blurred) {
  const edges = Object.fromEntries([...Object.keys(EDGES), 'silhouette'].map((name) => [name, [contrast(plain, name), contrast(blurred, name)]]))
  const detail = JSON.stringify(edges)
  for (const [before] of Object.values(edges)) assert.ok(before > 100, `the unfiltered edges must have contrast; ${detail}`)
  const retained = (name) => edges[name][1] / edges[name][0]
  for (const name of ['focus', 'silhouette']) {
    assert.ok(Math.abs(retained(name) - 1) < 0.08, `the ${name} in focus must keep its adjacent-pixel contrast; ${detail}`)
  }
  for (const name of ['near', 'far']) assert.ok(retained(name) < 0.85, `the ${name} edge must soften; ${detail}`)
  assert.ok(retained('middle') < 0.95 && retained('middle') > retained('far') + 0.08, `blur must grow with separation behind the focus; ${detail}`)
  return edges
}

/** A defocused post must soften on both sides of the occlusion edge against an in-focus wall. */
function assertNearSilhouette(plain, blurred) {
  const neighbors = ({ samples }) => ['dark', 'light'].map((side) => brightness(samples[`near-silhouette-${side}`]))
  const [outside, inside] = neighbors(plain)
  const [softOutside, softInside] = neighbors(blurred)
  const detail = JSON.stringify({ outside, inside, softOutside, softInside })
  assert.ok(inside - outside > 100, `the unfiltered post must have high contrast; ${detail}`)
  assert.ok(softOutside > outside + 15 && softInside < inside - 15, `both sides of the near silhouette must soften; ${detail}`)
  const retained = (softInside - softOutside) / (inside - outside)
  assert.ok(retained >= -0.02 && retained < 0.5, `the near silhouette must lose contrast without reversing it; ${detail}`)
  return { outside, inside, softOutside, softInside }
}

/** A two-pixel strip must spread continuously at full radius, without copies separated by dark gaps. */
function assertStrip(plain, blurred) {
  const profile = ({ samples }) => Array.from({ length: 21 }, (_, index) => brightness(samples[`strip${index}`]))
  const before = profile(plain)
  const after = profile(blurred)
  const detail = JSON.stringify({ before, after })
  assert.ok(before[10] - before[2] > 100, `the unfiltered strip must be thin and high-contrast; ${detail}`)
  assert.ok(after[10] < before[10] - 40 && after[2] > before[2] + 6, `the strip must spread and lose its sharp peak; ${detail}`)
  for (const side of [after.slice(0, 11).reverse(), after.slice(11)]) {
    assert.ok(side.every((level, i) => i === 0 || level <= side[i - 1] + 4), `the spread must fade without repeated peaks; ${detail}`)
  }
  return { before, after }
}

export async function assertDepthOfField(context, capture) {
  await mkdir(path.join(context.project, 'src/art'), { recursive: true })
  await writeFile(path.join(context.project, SKY), columnsPng({ width: 2048, height: 64 }, (x) =>
    Math.floor(x / 4) % 2 === 0 ? [36, 64, 91] : [144, 170, 186]))
  const draw = async (name, post) => {
    const frame = await capture(context, (scene) => focusRoom(scene, post), points)
    await context.keep(`depth-of-field-${name}`, frame.image)
    return frame
  }
  const plain = await draw('off', EFFECTS)
  const blurred = await draw('on', { ...EFFECTS, depthOfField: { maxRadius: 12 } })
  const dimmed = await draw('dimmed', { ...EFFECTS, depthOfField: { maxRadius: 12 }, exposure: 0.5 })
  const slight = await draw('subpixel', { ...EFFECTS, depthOfField: { maxRadius: 0.2 } })
  const edges = assertEdges(plain, blurred)
  const nearSilhouette = assertNearSilhouette(plain, blurred)
  const strip = assertStrip(plain, blurred)
  const adjacent = [contrast(plain, 'far-adjacent'), contrast(slight, 'far-adjacent')]
  assert.ok(adjacent[1] < adjacent[0] - 6, `a 0.2 pixel radius must still soften the edge: ${adjacent}`)
  const sky = [skyDetail(plain), skyDetail(blurred)]
  const white = [brightness(blurred.samples.white), brightness(dimmed.samples.white)]
  assert.ok(sky[0] > 12 && sky[1] < sky[0] * 0.8, `far sky detail must soften: ${sky}`)
  assert.ok(white[1] < white[0] - 10, `exposure must darken the filtered frame with bloom, fog and occlusion: ${white}`)
  assert.deepEqual(blurred.snapshot.post.depthOfField, { focusDistance: null, maxRadius: 12 })
  return { edges, nearSilhouette, strip, adjacent, sky, white }
}
