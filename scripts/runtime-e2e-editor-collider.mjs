import assert from 'node:assert/strict'

/** The capsule's radial mark and an outward target, projected through the edit camera. */
async function capsuleRadiusDrag(page, pagePoint) {
  const name = 'waica:editor-collider-size-radius'
  await page.waitForFunction((name) => globalThis.__waicaEditor.viewportGame()?.scene.getObjectByName(name)?.visible, name)
  const [mark, center] = await page.evaluate((name) => {
    const game = globalThis.__waicaEditor.viewportGame()
    const at = game.scene.getObjectByName(name).position
    const pivot = game.scene.getObjectByName('waica:editor-gizmo-pivot').position
    return [at, pivot].map(({ x, y, z }) => ({ x, y, z }))
  }, name)
  const from = await pagePoint(page, mark)
  const origin = await pagePoint(page, center)
  const length = Math.hypot(from.x - origin.x, from.y - origin.y)
  assert.ok(length > 5, 'the capsule radius mark must be drawn away from its center')
  return { from, to: { x: from.x + (from.x - origin.x) * 0.6, y: from.y + (from.y - origin.y) * 0.6 } }
}

/** Drag the Knight's capsule radius from the viewport and undo it in the Inspector. */
export async function resizeCapsuleAndUndo(page, pagePoint) {
  const collider = page.locator('.ed-comp').filter({ has: page.getByText('Collider', { exact: true }) })
  const radius = collider.getByRole('spinbutton', { name: /^Radius/ })
  const edit = collider.getByRole('button', { name: 'Edit in view' })
  const before = await radius.inputValue()
  await edit.click()
  const { from, to } = await capsuleRadiusDrag(page, pagePoint)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  const moved = await radius.inputValue()
  assert.ok(Number(moved) > Number(before), `dragging the capsule radius outward must enlarge it, got ${before} → ${moved}`)
  await page.keyboard.press('Control+z')
  await page.waitForFunction((before) => [...globalThis.document.querySelectorAll('.ed-comp input[type=number]')].some((input) => input.closest('label')?.textContent.trim() === 'Radius' && input.value === before), before)
  assert.equal(await radius.inputValue(), before, 'one undo restores the capsule radius')
  await page.keyboard.press('Escape')
  assert.equal(await edit.getAttribute('aria-pressed'), 'false')
}
