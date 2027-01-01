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
async function outlinePixels({ empty, knight, covered, selected, uncovered }) {
  const [bg, visible, wall, outline, reference] = await Promise.all([empty, knight, covered, selected, uncovered].map(globalThis.decodePng))
  const rgbDiff = (a, b, at) => Math.max(...[0, 1, 2].map((c) => Math.abs(a.data[at + c] - b.data[at + c])))
  const isAmberChange = (before, after, at) => {
    const [r, g, b] = after.data.subarray(at, at + 3)
    return r >= 230 && g >= 145 && g <= 210 && b <= 40 && rgbDiff(before, after, at) >= 20
  }
  let throughWall = 0
  let unobstructed = 0
  let shared = 0
  let atEdge = 0
  for (let i = 0; i < outline.data.length; i += 4) {
    const through = isAmberChange(wall, outline, i)
    if (through) throughWall += 1
    if (!isAmberChange(visible, reference, i)) continue
    unobstructed += 1
    if (through) shared += 1
    const neighbors = [-3, 0, 3].flatMap((y) => [-3, 0, 3].map((x) => i + 4 * (x + y * outline.width)))
    const onKnight = neighbors.map((at) => rgbDiff(bg, visible, at) > 8)
    if (onKnight.includes(true) && onKnight.includes(false)) atEdge += 1
  }
  return { throughWall, unobstructed, shared, atEdge }
}

async function checkOutline({ page, inspector, canvasShot }) {
  const covered = await canvasShot(page)
  await showEntities(page, { Wall: false })
  const knight = await canvasShot(page)
  await showEntities(page, { Player: false })
  const empty = await canvasShot(page)
  await showEntities(page, { Wall: true })
  // A stray pixel at the wall's edge may differ between two frames; the Knight itself is tens of thousands.
  const uncoveredPixels = (await inspector.compare(covered, await canvasShot(page))).differing
  assert.ok(uncoveredPixels <= 8, `the wall must cover the Knight: ${uncoveredPixels} pixels differ with the Knight hidden`)
  await showEntities(page, { Player: true })
  await page.locator('button.ed-x-item').filter({ hasText: /Player$/ }).first().click()
  const selected = await canvasShot(page)
  await showEntities(page, { Wall: false })
  const uncovered = await canvasShot(page)
  await showEntities(page, { Wall: true })
  const pixels = await inspector.evaluate(outlinePixels, { empty, knight, covered, selected, uncovered })
  const { throughWall, unobstructed, shared, atEdge } = pixels
  assert.ok(unobstructed > 100 && atEdge > 0.9 * unobstructed, `the amber edge must trace the Knight: ${JSON.stringify(pixels)}`)
  assert.ok(shared > 0.95 * Math.max(throughWall, unobstructed), `nearly the same full outline must show with and without the wall: ${JSON.stringify(pixels)}`)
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
    bands: [[22, 29], [34, 42], [55, 65], [78, 89], [101, 108]].map(([near, far]) => ({
      axis: screen(0, 0, 6 - far).x,
      major: [screen(-5, 0, 6 - far), screen(-5, 0, 6 - near)],
    })),
    wall: [screen(2.3, 0.8, -14.85), screen(3.7, 0.35, -14.85)],
    gap: screen(-2.25, 0, -7.25),
    // The default cell is 0.5: compare the ninth and tenth lines at the same depth, away from the axes.
    strength: [screen(-4.5, 0, -16.25), screen(-5, 0, -16.25)],
  }
}

async function gridPixels({ off, on, samples }) {
  const [a, b] = await Promise.all([off, on].map(globalThis.decodePng))
  const diff = (x, y) => {
    const i = 4 * (y * a.width + x)
    return Math.max(...[0, 1, 2].map((c) => Math.abs(a.data[i + c] - b.data[i + c])))
  }
  const peak = (x, y) => Math.max(...[-2, -1, 0, 1, 2].map((offset) => diff(Math.round(x) + offset, Math.round(y))))
  const mean = (scores) => scores.reduce((sum, score) => sum + score, 0) / scores.length
  const bands = samples.bands.map(({ axis, major: [top, bottom] }) => {
    const rows = Array.from({ length: Math.floor(bottom.y) - Math.ceil(top.y) + 1 }, (_, i) => Math.ceil(top.y) + i)
    const onAxis = rows.map((y) => peak(axis, y))
    // Follow the same off-axis grid line through each band rather than counting an axis as a cell.
    const offAxis = rows.map((y) => peak(top.x + (bottom.x - top.x) * (y - top.y) / (bottom.y - top.y), y))
    return { min: Math.min(...onAxis), mean: mean(onAxis), offAxis: mean(offAxis) }
  })
  const [top, bottom] = samples.wall
  let wall = 0
  for (let y = Math.ceil(top.y); y < bottom.y; y += 1) {
    for (let x = Math.ceil(top.x); x < bottom.x; x += 1) wall += diff(x, y)
  }
  return { bands, wall, gap: diff(Math.round(samples.gap.x), Math.round(samples.gap.y)), strength: samples.strength.map(({ x, y }) => peak(x, y)) }
}

function drawWallWithoutDepth() {
  const game = globalThis.__waicaEditor.viewportGame()
  game.find('Wall').node.traverse((object) => {
    if (!object.isMesh) return
    // Route the wall through the transparent pass but keep its full opacity for an exact pixel check.
    object.renderOrder = -1
    object.material.transparent = true
    object.material.depthWrite = false
    object.material.needsUpdate = true
  })
}

async function checkGrid({ page, inspector, canvasShot }) {
  await showEntities(page, { Player: false })
  const samples = await page.evaluate(gridSamplePoints)
  const canvas = await page.locator('.ed-viewport canvas').boundingBox()
  // Clear the selection on empty sky, clear of the toolbar whose grid button sits in the canvas's top left corner.
  await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 4)
  const off = await canvasShot(page)
  await toggleTo(page, 'Show grid', true)
  const on = await canvasShot(page)
  const { bands, wall, gap, strength } = await inspector.evaluate(gridPixels, { on, off, samples })
  const [near, beyondOldEdge, middle, distant, faded] = bands
  assert.ok(bands.slice(0, -1).every(({ min }) => min > 0) && near.mean * 0.6 < beyondOldEdge.mean && beyondOldEdge.mean > middle.mean && middle.mean > distant.mean && faded.mean === 0,
    `the axis must fade to nothing before far clipping: ${JSON.stringify(bands)}`)
  assert.ok(beyondOldEdge.offAxis > middle.offAxis && middle.offAxis > distant.offAxis && distant.offAxis > 0 && faded.offAxis === 0,
    `cell lines must continue and fade beyond the old edge, not just the axis: ${JSON.stringify(bands)}`)
  const [minor, major] = strength
  assert.ok(minor > 0 && major > 1.2 * minor, `the tenth line must be stronger than its neighbor: ${strength}`)
  assert.equal(wall, 0, 'grid lines behind the wall must not draw on it')
  assert.equal(gap, 0, 'the background between grid lines must not change')

  await page.evaluate(drawWallWithoutDepth)
  const blendedOn = await canvasShot(page)
  await toggleTo(page, 'Show grid', false)
  const blendedOff = await canvasShot(page)
  const blended = await inspector.evaluate(gridPixels, { on: blendedOn, off: blendedOff, samples })
  assert.equal(blended.wall, 0, 'a wall in the transparent pass must still blend over the grid')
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
