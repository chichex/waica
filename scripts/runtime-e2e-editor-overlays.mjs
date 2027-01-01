// Pixel checks for the editor's 3D overlays (issue #537), without changing the example or its digests.
import assert from 'node:assert/strict'

async function toggleTo(page, title, shown) {
  const button = page.getByTitle(title, { exact: true })
  if ((await button.getAttribute('aria-pressed')) !== String(shown)) await button.click()
}

function showEntities(page, visible) {
  return page.evaluate((visible) => {
    const game = globalThis.__waicaEditor.viewportGame()
    for (const [name, value] of Object.entries(visible)) game.find(name).node.visible = value
  }, visible)
}

/** Compare the amber edge on the wall with the actual, unoccluded outline of the Knight in the same pose. */
async function outlinePixels({ empty, knight, covered, selected }) {
  const [bg, visible, wall, outline] = await Promise.all([empty, knight, covered, selected].map(globalThis.decodePng))
  const rgbDiff = (a, b, at) => Math.max(...[0, 1, 2].map((c) => Math.abs(a.data[at + c] - b.data[at + c])))
  let changed = 0
  let atEdge = 0
  for (let i = 0; i < outline.data.length; i += 4) {
    const [r, g, b] = outline.data.subarray(i, i + 3)
    if (r < 230 || g < 145 || g > 210 || b > 40 || rgbDiff(wall, outline, i) < 20) continue
    changed += 1
    const neighbors = [-3, 0, 3].flatMap((y) => [-3, 0, 3].map((x) => i + 4 * (x + y * outline.width)))
    const onKnight = neighbors.map((at) => rgbDiff(bg, visible, at) > 8)
    if (onKnight.includes(true) && onKnight.includes(false)) atEdge += 1
  }
  return { changed, atEdge }
}

async function checkOutline({ page, inspector, canvasShot }) {
  const covered = await canvasShot(page)
  await showEntities(page, { Wall: false })
  const knight = await canvasShot(page)
  await showEntities(page, { Player: false })
  const empty = await canvasShot(page)
  await showEntities(page, { Wall: true })
  assert.equal((await inspector.compare(covered, await canvasShot(page))).differing, 0, 'the wall completely covers the Knight')
  await showEntities(page, { Player: true })
  await page.locator('button.ed-x-item').filter({ hasText: /Player$/ }).first().click()
  const selected = await canvasShot(page)
  const { changed, atEdge } = await inspector.evaluate(outlinePixels, { empty, knight, covered, selected })
  assert.ok(changed > 100 && atEdge > 0.9 * changed, `the amber pixels must trace the hidden Knight: ${atEdge}/${changed}`)
}

/** A low, level camera sees ground past the old boundary at z=-25 (view depth 31). */
function gridSamplePoints() {
  const game = globalThis.__waicaEditor.viewportGame()
  game.find('Wall').position.set(3, 1, -15)
  game.camera.position.set(0, 3, 6)
  game.camera.lookAt(0, 3, -1)
  game.camera.fov = 35
  game.camera.updateProjectionMatrix()
  game.camera.updateMatrixWorld()
  const screen = (x, y, z) => game.worldToScreen({ x, y, z })
  return {
    bands: [[22, 29], [34, 42], [55, 65], [78, 89], [101, 108]].map(([near, far]) => [screen(0, 0, 6 - far), screen(0, 0, 6 - near)]),
    wall: [screen(2.3, 0.8, -14.85), screen(3.7, 0.35, -14.85)],
    gap: screen(-2.25, 0, -7.25),
  }
}

async function gridPixels({ off, on, samples }) {
  const [a, b] = await Promise.all([off, on].map(globalThis.decodePng))
  const diff = (x, y) => {
    const i = 4 * (y * a.width + x)
    return Math.max(...[0, 1, 2].map((c) => Math.abs(a.data[i + c] - b.data[i + c])))
  }
  const bands = samples.bands.map(([top, bottom]) => {
    const center = Math.round(top.x)
    const rows = Array.from({ length: Math.floor(bottom.y) - Math.ceil(top.y) + 1 }, (_, i) => Math.ceil(top.y) + i)
    const axis = rows.map((y) => Math.max(...[-2, -1, 0, 1, 2].map((x) => diff(center + x, y))))
    const offAxis = rows.filter((y) => Array.from({ length: 80 }, (_, i) => diff(center - 12 - i, y)).some((delta) => delta > 4)).length
    return { min: Math.min(...axis), mean: axis.reduce((sum, score) => sum + score, 0) / rows.length, offAxis }
  })
  const [top, bottom] = samples.wall
  let wall = 0
  for (let y = Math.ceil(top.y); y < bottom.y; y += 1) {
    for (let x = Math.ceil(top.x); x < bottom.x; x += 1) wall += diff(x, y)
  }
  return { bands, wall, gap: diff(Math.round(samples.gap.x), Math.round(samples.gap.y)) }
}

async function checkGrid({ page, inspector, canvasShot }) {
  await showEntities(page, { Player: false })
  const samples = await page.evaluate(gridSamplePoints)
  const canvas = await page.locator('.ed-viewport canvas').boundingBox()
  await page.mouse.click(canvas.x + 20, canvas.y + 20) // Clear the selection on empty sky.
  const off = await canvasShot(page)
  await toggleTo(page, 'Show grid', true)
  const on = await canvasShot(page)
  const { bands, wall, gap } = await inspector.evaluate(gridPixels, { on, off, samples })
  const [near, beyondOldEdge, middle, distant, faded] = bands
  assert.ok(beyondOldEdge.min > 0 && beyondOldEdge.offAxis > 0, `lines must continue past the old edge: ${JSON.stringify(bands)}`)
  assert.ok(bands.slice(0, -1).every(({ min }) => min > 0) && near.mean * 0.6 < beyondOldEdge.mean && beyondOldEdge.mean > middle.mean && middle.mean > distant.mean && faded.mean === 0,
    `the grid should fade to nothing before far clipping, without an edge: ${JSON.stringify(bands)}`)
  assert.equal(wall, 0, 'grid lines behind the wall must not draw on it')
  assert.equal(gap, 0, 'the background between grid lines must not change')
}

export async function checkEditor3dOverlays({ page, url, files, scenePath, openProject, inspector, canvasShot, savedScene, saveSettleMs }) {
  const player = JSON.parse(files[scenePath]).entities.find(({ name }) => name === 'Player')
  const scene = {
    waicaScene: 3,
    render: { space: '3d', lighting: { ambient: { color: '#ffffff', intensity: 1 } }, shadows: { quality: 'off' } },
    camera: { kind: 'perspective', position: [0, 1.1, 6], target: [0, 1.1, 0], far: 110 },
    entities: [
      { ...player, position: [0, 0, 0] },
      { name: 'Wall', position: [0, 1, 2], scale: [4, 3, 0.3], components: [{ type: 'Model', props: { shape: 'box', color: '#486078' } }] },
    ],
  }
  await page.goto(url)
  await openProject(page, { ...files, [scenePath]: JSON.stringify(scene) })
  const before = await savedScene(page)
  await toggleTo(page, 'Show grid', false)
  await toggleTo(page, 'Show helpers', false)
  await checkOutline({ page, inspector, canvasShot })
  await checkGrid({ page, inspector, canvasShot })
  await page.waitForTimeout(saveSettleMs)
  assert.deepEqual(await savedScene(page), before, 'selection and grid toggling must not change the scene file')
}
