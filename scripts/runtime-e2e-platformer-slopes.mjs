// Issue #342 (ADR 0059): the platformer demo's slopes, one-way tiles and a
// steep slope, played in a real browser through the MCP. The Player lands on
// the demo's ramp and walks up it with its feet on the surface (the box
// hitbox floated 0.225 over it), jumps up through a one-way Tilemap cell and
// lands on top of it, and slides down a slope steeper than its maxSlope
// instead of standing on it.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** Half the demo Player's hitbox height (PlatformerMotor's default 0.95): its center over its feet. */
const HALF_HEIGHT = 0.95 / 2
/** How far the feet may sit from the surface under the center. */
const TOLERANCE = 1e-3
/** The top of the demo's Ramp-1 (4×2 at (18.5, -3), rising to the right) under x. */
const rampTop = (x) => -4 + (x - 16.5) / 2

/** A one-way Tilemap shelf of two 1×1 cells, x 12..14 and y -3..-2, over Ground-B (top -4). */
const SHELF = {
  name: 'Shelf',
  position: [12, -3],
  components: [{ type: 'Tilemap', props: { mapWidth: 2, mapHeight: 1, cellSize: 1, cells: [0, 0], oneWayTiles: [0] } }],
}
/** A 1×2 wedge rising to the right over Ground-B, x 15..16 and y -4..-2: 63.4°, steeper than the demo's maxSlope 45. */
const STEEP = {
  name: 'Steep',
  position: [15.5, -3],
  components: [
    { type: 'Sprite', props: { width: 1, height: 2, color: 0x264653 } },
    { type: 'Solid', props: { width: 1, height: 2, shape: 'polygon', points: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]] } },
  ],
}
/** Entities that move or shoot on their own: gone, so only the Player moves. */
const WANDERERS = new Set(['Slime-1', 'Slime-2', 'Turret'])

/** The demo's main scene with the shelf and the wedge, no wanderers, and the Player at `at`. */
async function prepare(project, at) {
  const sceneFile = path.join(project, 'src/scenes/main.scene.json')
  const scene = JSON.parse(await readFile(sceneFile, 'utf8'))
  const kept = scene.entities.filter((entity) => !WANDERERS.has(entity.name) && entity.name !== SHELF.name && entity.name !== STEEP.name)
  scene.entities = [...kept.map((entity) => (entity.name === 'Player' ? { ...entity, position: at } : entity)), SHELF, STEEP]
  await writeFile(sceneFile, `${JSON.stringify(scene, null, 2)}\n`)
}

/** A Run Session of the prepared Project: control and inspect it, then stop it. */
async function session({ helpers, client, project, chrome }) {
  const { call, assertUrlClosed } = helpers
  const start = await call(client, 'start_project', {
    project_path: project, browser_executable_path: chrome.executablePath, timeout_ms: 15_000,
  })
  assert.equal(start.isError, undefined, `platformer-slopes start_project failed: ${JSON.stringify(start)}`)
  const control = (operation, fields = {}) => call(client, 'control_runtime', { project_path: project, operation, ...fields })
  const player = async () => {
    const inspected = await call(client, 'inspect_runtime', { project_path: project, entity_names: ['Player'], component_types: ['PlatformerMotor'] })
    const entity = inspected.structuredContent.snapshot.entities[0]
    assert.ok(entity, 'the snapshot must hold the Player')
    const motor = entity.components.find((component) => component.type === 'PlatformerMotor')?.state
    const { x, y } = entity.transform.position
    return { x, y, grounded: motor?.grounded, pointed: motor?.pointedFeet, vx: motor?.vx }
  }
  const stop = async () => {
    const stopped = await call(client, 'stop_project', { project_path: project })
    assert.equal(stopped.structuredContent.stopped, true)
    await assertUrlClosed(start.structuredContent.url)
  }
  return { control, player, stop }
}

/** Steps one frame at a time, at most `limit`, reading the Player after each, until `done(seen)`; returns every reading. */
async function stepWhile(run, { limit, done }) {
  const seen = []
  for (let frame = 0; frame < limit; frame++) {
    await run.control('step', { frames: 1 })
    seen.push(await run.player())
    if (done(seen.at(-1))) break
  }
  return seen
}

/** Lands on the ramp's middle, then walks up it onto the plateau with its feet on the surface every step. */
async function rampPart(context) {
  await prepare(context.project, [18.5, 0])
  const run = await session(context)
  try {
    await run.control('step', { frames: 60 })
    const landed = await run.player()
    assert.equal(landed.grounded, true, `the Player must land on the ramp; ${JSON.stringify(landed)}`)
    assert.equal(landed.pointed, true, `the Player must stand on the ramp on its pointed underside; ${JSON.stringify(landed)}`)
    const landedFloat = Math.abs(landed.y - HALF_HEIGHT - rampTop(landed.x))
    assert.ok(landedFloat < TOLERANCE, `the Player's feet must rest on the ramp, not float ${landedFloat} over it; ${JSON.stringify(landed)}`)
    await run.control('hold', { action: 'right' })
    const walk = await stepWhile(run, { limit: 60, done: (seen) => seen.x >= 21 })
    await run.control('release', { action: 'right' })
    const onRamp = walk.filter((seen) => seen.x > 17 && seen.x < 20)
    assert.ok(onRamp.length > 0, `the walk must cross the ramp; ${JSON.stringify(walk)}`)
    const walkFloat = Math.max(...onRamp.map((seen) => Math.abs(seen.y - HALF_HEIGHT - rampTop(seen.x))))
    assert.ok(walkFloat < TOLERANCE, `walking up, the feet must stay on the ramp; floated ${walkFloat}`)
    assert.ok(walk.every((seen) => seen.grounded), `walking up, the Player must stay on the ground; ${JSON.stringify(walk)}`)
    const top = walk.at(-1)
    assert.ok(Math.abs(top.y - HALF_HEIGHT + 2) < TOLERANCE, `the Player must end on the plateau (top -2); ${JSON.stringify(top)}`)
    return { rampLandedFloat: landedFloat, rampWalkFloat: walkFloat, rampSteps: onRamp.length }
  } finally {
    await run.stop()
  }
}

/** Jumps from the ground up through the one-way shelf and lands on top of it (top -2). */
async function shelfPart(context) {
  await prepare(context.project, [13, -3.5])
  const run = await session(context)
  try {
    await run.control('step', { frames: 30 })
    const standing = await run.player()
    assert.ok(standing.grounded && Math.abs(standing.y - HALF_HEIGHT + 4) < TOLERANCE, `the Player must stand on the ground under the shelf; ${JSON.stringify(standing)}`)
    await run.control('hold', { action: 'jump' })
    const jump = await stepWhile(run, { limit: 90, done: (seen) => seen.grounded && seen.y > standing.y + 1 })
    await run.control('release', { action: 'jump' })
    const landed = jump.at(-1)
    assert.ok(landed.grounded && Math.abs(landed.y - HALF_HEIGHT + 2) < TOLERANCE, `the Player must land on the one-way shelf (top -2); ${JSON.stringify(jump)}`)
    return { shelfLanded: landed.y }
  } finally {
    await run.stop()
  }
}

/** Drops onto the steep wedge and slides down it to the ground on its left, never standing on the wedge. */
async function steepPart(context) {
  await prepare(context.project, [15.3, 0])
  const run = await session(context)
  try {
    const fall = await stepWhile(run, { limit: 120, done: (seen) => seen.grounded && Math.abs(seen.y - HALF_HEIGHT + 4) < TOLERANCE })
    const settled = fall.at(-1)
    assert.ok(settled.grounded && Math.abs(settled.y - HALF_HEIGHT + 4) < TOLERANCE, `the Player must slide down to the ground (top -4); ${JSON.stringify(fall)}`)
    assert.ok(settled.x < 15 - 0.45 + TOLERANCE, `the Player must end left of the wedge; ${JSON.stringify(settled)}`)
    const onWedge = fall.filter((seen) => seen.y - HALF_HEIGHT > -4 + TOLERANCE && seen.x > 14.5)
    assert.ok(onWedge.length > 0, `the Player must touch the wedge on its way down; ${JSON.stringify(fall)}`)
    assert.ok(onWedge.every((seen) => !seen.grounded), `the Player must never stand on the steep wedge; ${JSON.stringify(onWedge)}`)
    return { steepSettledX: settled.x, steepSlideSteps: onWedge.length }
  } finally {
    await run.stop()
  }
}

/** The whole leg; `helpers` are runtime-e2e.mjs's own. */
export async function runPlatformerSlopesLeg({ client, root, parent, chrome, viteBin, engineRoot, helpers }) {
  const project = await helpers.makeDemoProject({
    client, root, parent, viteBin, engineRoot, archetype: 'platformer', name: 'waica-platformer-slopes',
  })
  const context = { helpers, client, project, chrome }
  const ramp = await rampPart(context)
  const shelf = await shelfPart(context)
  const steep = await steepPart(context)
  return { platformerSlopes: { ...ramp, ...shelf, ...steep } }
}
