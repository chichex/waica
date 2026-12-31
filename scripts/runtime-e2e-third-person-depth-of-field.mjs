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
const EDGES = { near: [95, 7], focus: [245, FOCUS], middle: [392, 12.5], far: [542, 22] }
const EFFECTS = { hdr: true, bloom: {}, ambientOcclusion: {} }

const box = (name, { position, scale }, color) => ({ name, position, scale, components: [{ type: 'Model', props: { shape: 'box', color } }] })

/** Both sides of each edge are at the same depth, so the check measures blur, not a change in coverage or occlusion. */
function edgePanels() {
  return Object.entries(EDGES).flatMap(([name, [edge, depth]]) => {
    const unit = 2 * Math.tan(FOV * Math.PI / 360) * depth / 360
    const y = (180 - ROW) * unit
    const scale = [60 * unit, 95 * unit, 0.1]
    return [-1, 1].map((side) => {
      const position = [(edge - 320 + side * 30) * unit, y, -depth - 0.05]
      return box(`${name} ${side}`, { position, scale }, side < 0 ? 0x111111 : 0xffffff)
    })
  })
}

function focusRoom(scene, post) {
  scene.render = {
    space: '3d', shadows: { quality: 'off' }, post,
    lighting: { sky: { image: SKY }, fog: { near: 15, far: 65, color: '#222222' } },
  }
  scene.camera = { kind: 'perspective', position: [0, 0, 0], target: [0, 0, -FOCUS], fov: FOV }
  scene.entities = [
    ...edgePanels(),
    box('Floor', { position: [0, -3, -14], scale: [35, 0.2, 24] }, 0x505050),
    { name: 'Key', components: [{ type: 'Sun', props: { intensity: 1.5, direction: [0, -0.5, -1] } }] },
  ]
  scene.ui = []
}

function points() {
  const edges = Object.entries(EDGES).flatMap(([name, [x]]) => [
    [`${name}-dark`, { x: x - 4, y: ROW }], [`${name}-light`, { x: x + 3, y: ROW }],
  ])
  const sky = Array.from({ length: 64 }, (_, index) => [`sky${index}`, { x: 288 + index, y: 44 }])
  return Object.fromEntries([...edges, ...sky, ['white', { x: EDGES.focus[0] + 24, y: ROW }]])
}

const contrast = ({ samples }, edge) => brightness(samples[`${edge}-light`]) - brightness(samples[`${edge}-dark`])

/** Mean contrast of neighbouring sky pixels: the sky itself has fine detail, not just a silhouette to blur against. */
function skyDetail({ samples }) {
  const levels = Array.from({ length: 64 }, (_, index) => brightness(samples[`sky${index}`]))
  return levels.slice(1).reduce((sum, level, index) => sum + Math.abs(level - levels[index]), 0) / 63
}

function assertEdges(plain, blurred) {
  const edges = Object.fromEntries(Object.keys(EDGES).map((name) => [name, [contrast(plain, name), contrast(blurred, name)]]))
  const detail = JSON.stringify(edges)
  for (const [before] of Object.values(edges)) assert.ok(before > 100, `the unfiltered edges must have contrast; ${detail}`)
  const retained = (name) => edges[name][1] / edges[name][0]
  assert.ok(Math.abs(retained('focus') - 1) < 0.08, `the edge in focus must keep its contrast; ${detail}`)
  for (const name of ['near', 'far']) assert.ok(retained(name) < 0.85, `the ${name} edge must soften; ${detail}`)
  assert.ok(retained('middle') < 0.95 && retained('middle') > retained('far') + 0.08, `blur must grow with separation behind the focus; ${detail}`)
  return edges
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
  const edges = assertEdges(plain, blurred)
  const sky = [skyDetail(plain), skyDetail(blurred)]
  const white = [brightness(blurred.samples.white), brightness(dimmed.samples.white)]
  assert.ok(sky[0] > 12 && sky[1] < sky[0] * 0.8, `far sky detail must soften: ${sky}`)
  assert.ok(white[1] < white[0] - 10, `exposure must darken the filtered frame with bloom, fog and occlusion: ${white}`)
  assert.deepEqual(blurred.snapshot.post.depthOfField, { focusDistance: null, maxRadius: 12 })
  return { edges, sky, white }
}
