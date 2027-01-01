// The optional ground pixel checks for the 3D Prefab Stage (issue #528).
import assert from 'node:assert/strict'

const VIEW_KEY = 'waica:editor:view'
const KEY_LIGHT = 'waica:editor-stage-light'
const GROUND = 'waica:editor-stage-ground'
const TORCH_CASTER = 'stage-shadow-test-caster'
const groundToggle = (page) => page.getByRole('button', { name: 'Show ground', exact: true })

export async function setStageGround(page, shown) {
  const toggle = groundToggle(page)
  if (await toggle.getAttribute('aria-pressed') !== String(shown)) await toggle.click()
}

/** Open stages with their historical lighting; only the requested ground comparisons opt in. */
export async function withStageGroundOff(page, run) {
  const before = await page.evaluate((key) => {
    const text = globalThis.localStorage.getItem(key)
    let view = {}
    try { view = JSON.parse(text ?? '{}') } catch { /* unreadable preferences use defaults */ }
    globalThis.localStorage.setItem(key, JSON.stringify({ ...view, ground: false }))
    return text
  }, VIEW_KEY)
  try {
    return await run()
  } finally {
    await page.evaluate(({ key, before }) => {
      if (before === null) globalThis.localStorage.removeItem(key)
      else globalThis.localStorage.setItem(key, before)
    }, { key: VIEW_KEY, before })
  }
}

/** Runs in the PNG inspector; restricts the comparison to the patch and, if given, outside the model's silhouette. */
async function groundPixels({ off, on, empty, patch }) {
  const a = await globalThis.decodePng(off)
  const b = await globalThis.decodePng(on)
  const silhouette = empty ? (await globalThis.decodePng(empty)).data : null
  const rgb = (png, i) => png[i] + png[i + 1] + png[i + 2]
  const same = (a, b, i) => a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]
  const result = { sampled: 0, changed: 0, darker: 0 }
  for (let y = Math.max(0, Math.ceil(patch.minY)); y <= Math.min(a.height - 1, patch.maxY); y++) {
    for (let x = Math.max(0, Math.ceil(patch.minX)); x <= Math.min(a.width - 1, patch.maxX); x++) {
      const i = (y * a.width + x) * 4
      if (silhouette && !same(a.data, silhouette, i)) continue
      result.sampled++
      if (!same(a.data, b.data, i)) result.changed++
      if (rgb(a.data, i) - rgb(b.data, i) >= 12) result.darker++
    }
  }
  return result
}

function patchAround({ x, y }, radius) {
  return { minX: x - radius, maxX: x + radius, minY: y - radius, maxY: y + radius }
}

/** A patch on the plane well off to either side of the Knight, where the background should still show. */
function knightBackdrop({ box, groundName }) {
  const game = globalThis.__waicaEditor.viewportGame()
  const ground = game.scene.getObjectByName(groundName)
  const canvas = globalThis.document.querySelector('.ed-viewport canvas')
  // The Knight's silhouette includes its selection outline: the first points may fall a pixel inside it.
  for (const offset of [1, 1.3, 0.7, -1, -1.3, -0.7, 1.5, 1.7, -1.5, -1.7]) {
    const point = ground.position.clone().set(offset, 0, -offset / 2)
    const at = game.worldToScreen(point)
    if (!at || Math.min(at.x, at.y, canvas.clientWidth - at.x, canvas.clientHeight - at.y) < 8) continue
    if (at.x >= box.minX - 8 && at.x <= box.maxX + 8) continue
    const local = ground.worldToLocal(point)
    if (Math.abs(local.x) < 0.4 && Math.abs(local.y) < 0.4) return at
  }
  return null
}

export async function knightGround({ page, inspector, capture, off, empty, model }) {
  assert.ok(model.box, 'the ground check needs the Knight silhouette')
  await setStageGround(page, true)
  const on = await capture(page)
  const control = await page.evaluate(knightBackdrop, { box: model.box, groundName: GROUND })
  assert.ok(control, 'the stage must show a patch of unshadowed ground beside the Knight')
  const keyCasts = await page.evaluate((name) => globalThis.__waicaEditor.viewportGame().scene.getObjectByName(name).castShadow, KEY_LIGHT)
  assert.equal(keyCasts, true, 'the key light must cast when the ground is shown')
  await setStageGround(page, false)
  const { minX, maxX, maxY, minY } = model.box
  const footMargin = (maxY - minY) * 0.18
  const feet = { minX: minX - footMargin, maxX: maxX + footMargin, minY: maxY - footMargin, maxY: maxY + footMargin }
  const contact = await inspector.evaluate(groundPixels, { off, on, empty, patch: feet })
  const backdrop = await inspector.evaluate(groundPixels, { off, on, empty, patch: patchAround(control, 4) })
  assert.ok(contact.darker >= 25, `the ground must darken beyond the silhouette at the Knight's feet: ${JSON.stringify(contact)}`)
  assert.ok(backdrop.sampled >= 49 && backdrop.changed === 0, `ground outside the shadow must leave the background unchanged: ${JSON.stringify(backdrop)}`)
  return { contact, backdrop }
}

/** Put a temporary caster between the torch's own PointLight and a known visible spot on y=0. */
function addTorchCaster({ keyName, casterName }) {
  const game = globalThis.__waicaEditor.viewportGame()
  const torch = game.find('torch')
  const model = torch.components.find((component) => component.constructor.componentName === 'Model')
  const point = torch.components.find((component) => component.constructor.componentName === 'PointLight')
  const lightAt = point.light.getWorldPosition(torch.position.clone())
  const target = torch.position.clone().set(0.85, 0, 0.8)
  const caster = game.spawn(casterName)
  caster.position.copy(lightAt).lerp(target, 0.5)
  caster.add(model.constructor, { shape: 'box', size: 0.18, castShadows: false, receiveShadows: false })
  game.camera.position.set(1.8, 2.5, 3.2)
  game.camera.lookAt(0, 0.2, 0.25)
  return {
    sample: game.worldToScreen(target),
    ownCasts: point.light.castShadow && lightAt.distanceTo(target) < game.shadows.resolve(point).maxDistance,
    keyVisible: game.scene.getObjectByName(keyName).visible,
  }
}

export async function torchGround({ page, inspector, capture }) {
  const { sample, ownCasts, keyVisible } = await page.evaluate(addTorchCaster, { keyName: KEY_LIGHT, casterName: TORCH_CASTER })
  assert.ok(sample && ownCasts && !keyVisible, 'the torch must cover the sample with its own shadow and no key light')
  await setStageGround(page, true)
  const off = await capture(page)
  await page.evaluate((name) => {
    const [model] = globalThis.__waicaEditor.viewportGame().find(name).components
    model.castShadows = true
  }, TORCH_CASTER)
  const on = await capture(page)
  await setStageGround(page, false)
  const pixels = await inspector.evaluate(groundPixels, { off, on, patch: patchAround(sample, 16) })
  assert.ok(pixels.darker >= 25, `the torch's own light must cast onto the ground: ${JSON.stringify(pixels)}`)
  return pixels
}
