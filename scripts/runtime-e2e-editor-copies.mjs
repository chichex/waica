// Issue #489: painting the copies of a Model, part of the editor-3d leg. A
// project whose main scene holds one small box opens in a page of its own; the
// brush is armed in the inspector and dragged over the ground with the real
// mouse. The copies are on the stage before the button is let go, and in the
// scene file once the editor saves it.
import assert from 'node:assert/strict'

/** The box is the scene's Player, the entity openProject waits for. */
const SCENE = {
  waicaScene: 3,
  render: { space: '3d' },
  camera: { kind: 'perspective', position: [0, 6, 12], target: [0, 0, 0], fov: 50 },
  entities: [{ name: 'Player', position: [0, 0, -4], components: [{ type: 'Model', props: { shape: 'box', size: 0.3 } }] }],
}
/** The drag, over the ground in front of the box, and the brush's radius as the inspector starts it, in metres. */
const FROM = [-3, 0, 3]
const TO = [3, 0, 3]
const RADIUS = 2
const MIN_COPIES = 5
const DRAG_STEPS = 12
/** What rounding to the pixel and to the four decimals of the text may add. */
const SLACK = 0.05

/** Where a world point is drawn, in page px. */
async function pagePoint(page, [x, y, z]) {
  const at = await page.evaluate((point) => globalThis.__waicaEditor.viewportGame().worldToScreen(point), { x, y, z })
  assert.ok(at, `world point ${JSON.stringify([x, y, z])} is not in view`)
  const box = await page.locator('.ed-viewport canvas').boundingBox()
  return { x: box.x + at.x, y: box.y + at.y }
}

/** How many copies the live Model has: null while it draws one model. */
const liveCount = (page) =>
  page.evaluate(() => {
    const player = globalThis.__waicaEditor.viewportGame().find('Player')
    return player.components.find((component) => component.constructor.componentName === 'Model').copyCount?.total ?? null
  })

/** Selects the box and arms the brush, and waits for the frame that lets the gizmo go. */
async function armBrush(page) {
  await page.locator('button.ed-x-item').filter({ hasText: /Player$/ }).first().click()
  const card = page.getByRole('group', { name: 'Copies' })
  await card.getByRole('button', { name: 'Paint copies' }).click()
  await page.waitForFunction(() => {
    const gizmo = globalThis.__waicaEditor.viewportGame()?.scene.children.find((child) => child.name === 'waica:editor-gizmo')
    return gizmo !== undefined && gizmo.controls.object === undefined
  }, undefined, { timeout: 10_000 })
  return card
}

/** One stroke with the real mouse; how many copies there were before the button was let go. */
async function paintStroke(page) {
  const [from, to] = [await pagePoint(page, FROM), await pagePoint(page, TO)]
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: DRAG_STEPS })
  const whilePressed = await liveCount(page)
  await page.mouse.up()
  return whilePressed
}

/** The copies in the scene file, each as its nine numbers, once the editor has saved them. */
async function savedCopies(page, scenePath) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const scene = JSON.parse(await page.evaluate((path) => globalThis.__waicaEditor.readText(path), scenePath))
    const { copies } = scene.entities[0].components[0].props
    if (copies) return copies.split(';').map((copy) => copy.split(' ').map(Number))
    await page.waitForTimeout(100)
  }
  throw new Error('the painted copies never reached the scene file')
}

/** How far a world point is from the drag. */
function fromDrag([x, y, z]) {
  const along = Math.min(Math.max(x, FROM[0]), TO[0])
  return Math.hypot(x - along, y, z - FROM[2])
}

/** Opens `files` with their main scene, at `scenePath`, replaced by the one of the box, and paints it over the ground. */
export async function runPaintCopiesFlow({ page, url, files, scenePath, openProject }) {
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  await page.goto(url)
  await openProject(page, { ...files, [scenePath]: JSON.stringify(SCENE) })
  const card = await armBrush(page)
  const whilePressed = await paintStroke(page)
  const copies = await savedCopies(page, scenePath)

  assert.ok(whilePressed >= MIN_COPIES, `the copies must be on the stage before the button is let go; ${whilePressed} were`)
  assert.equal(copies.length, whilePressed, 'the scene file must hold the copies that the stroke showed')
  assert.ok(copies.every((copy) => copy.length === 9 && copy.every(Number.isFinite)), `each copy must be nine numbers; ${JSON.stringify(copies)}`)
  // The box stands at [0, 0, -4], and its copies are in its frame.
  const strays = copies.map(([x, y, z]) => [x, y, z - 4]).filter((at) => Math.abs(at[1]) > 0.001 || fromDrag(at) > RADIUS + SLACK)
  assert.deepEqual(strays, [], 'every copy must rest on the ground, under the brush')
  await card.getByText(`${copies.length} copies`, { exact: true }).waitFor({ timeout: 10_000 })
  assert.deepEqual(pageErrors, [], 'painting copies must raise no page error in the editor')
  return { copies: copies.length }
}
