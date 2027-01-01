// The Prefab Stage flow of the editor-3d leg (issue #297, ADR 0052): in the
// editor that already has the third-person demo open, the Explorer opens the
// Knight's prefab on its 3D stage. The checks are those a person would make: the
// Knight is drawn and framed in the middle of the view, the stage's key light
// shades it, its collider is drawn as a helper, the grid is drawn down to the
// bottom of the view (under the camera too), a middle drag orbits the stage,
// the Locomotion blend and a clip preview play on the prefab itself, and the
// prefab file stays byte for byte as it was. The torch, which brings its own
// PointLight, is lit by it alone. The skeleton holds a sword in its prefab
// (issue #362, ADR 0061): its stage shows the sword in its hand, drawn and
// framed separately from the selection outline, with the children listed under
// the prefab's row. Its pixels are compared on every Render Backend
// leg that runs (the WebGPU one draws on SwiftShader since issue #304; pull request
// CI runs WebGL2 alone, ADR 0054).
import assert from 'node:assert/strict'
import { knightGround, torchGround, withStageGroundOff } from './runtime-e2e-editor-stage-ground.mjs'

const PLAYER_PREFAB_PATH = 'src/characters/player.character.json'
const SKELETON_PREFAB_PATH = 'src/characters/skeleton.character.json'
const KEY_LIGHT = 'waica:editor-stage-light'
/** The stage camera's start position (STAGE_CAMERA in packages/editor/src/editor/prefab-stage.ts). */
const STAGE_START = [2.5, 2, 4.5]
/** Pixels the Knight must cover, the share of the view's height it must fill once framed, and how far off center its middle may be. */
const MIN_MODEL_PIXELS = 5000
const MIN_FRAMED_HEIGHT = 0.4
const MAX_CENTER_OFFSET = 1 / 6
/** Pixels the key light, the collider helper, an orbit and the blend's pose must change at least. */
const MIN_LIGHT_PIXELS = 2000
const MIN_HELPER_PIXELS = 100
/** How far down the view the grid must reach: it is drawn under the camera too, not only far away (issue #297). */
const MIN_GRID_REACH = 0.9
const MIN_CHANGED_PIXELS = 50
/** Pixels the skeleton's blade must cover on its stage: a thin box, so well under the Knight's. */
const MIN_BLADE_PIXELS = 100
const ORBIT_PX = 120
const PREVIEW_FRAMES = 60
/** Longer than the editor's 600 ms save debounce, with margin. */
const SAVE_SETTLE_MS = 1500

/** Waits `count` animation frames of the page. */
async function frames(page, count) {
  for (let frame = 0; frame < count; frame += 1) await page.evaluate(() => new Promise((resolve) => globalThis.requestAnimationFrame(resolve)))
}

/** The canvas as a PNG (base64), after two frames so the last change is drawn. */
async function canvasShot(page) {
  await frames(page, 2)
  return (await page.locator('.ed-viewport canvas').screenshot()).toString('base64')
}

/** Runs in the PNG inspector's page: how many pixels differ between two PNGs, and the box around them. */
async function diffBoxInPage({ left, right }) {
  const a = await globalThis.decodePng(left)
  const b = await globalThis.decodePng(right)
  let count = 0
  const box = { minX: a.width, minY: a.height, maxX: -1, maxY: -1 }
  for (let index = 0; index < a.data.length; index += 4) {
    if (a.data[index] === b.data[index] && a.data[index + 1] === b.data[index + 1] && a.data[index + 2] === b.data[index + 2]) continue
    count += 1
    const x = (index / 4) % a.width
    const y = Math.floor(index / 4 / a.width)
    box.minX = Math.min(box.minX, x)
    box.minY = Math.min(box.minY, y)
    box.maxX = Math.max(box.maxX, x)
    box.maxY = Math.max(box.maxY, y)
  }
  return { width: a.width, height: a.height, count, box: count > 0 ? box : null }
}

/** A project file as the editor holds it. */
const readText = (page, filePath) => page.evaluate((target) => globalThis.__waicaEditor.readText(target), filePath)

/** Opens `name`'s prefab from the Explorer and waits for its stage: a 3D Game whose Model drew its glb, framed on the next frames. */
async function openStage(page, name) {
  // A prefab row reads its icon then its name; case-sensitive, so a scene row (Player, Torch …) never matches.
  await page.locator('button.ed-x-item').filter({ hasText: new RegExp(`${name}$`) }).first().click()
  await page.waitForFunction(
    (entity) => {
      const game = globalThis.__waicaEditor.viewportGame()
      const stage = game?.find(entity)
      // A Model hangs its glb's (empty) root at once; the meshes arrive when the file has loaded.
      let meshes = 0
      stage?.node.traverse((object) => {
        if (object.isMesh) meshes += 1
      })
      return game?.space === '3d' && meshes > 0
    },
    name,
    { timeout: 30_000 },
  )
  await frames(page, 3)
  return page.evaluate(({ entity, keyLight }) => {
    const game = globalThis.__waicaEditor.viewportGame()
    const key = game.scene.getObjectByName(keyLight)
    const icons = []
    game.scene.traverseVisible((object) => {
      if (object.name === 'waica:editor-icon') icons.push(object.name)
    })
    return {
      entities: game.entities.map((each) => each.name),
      lights: game.find(entity).components.map((component) => component.constructor.componentName).filter((type) => /Light|^Sun$/.test(type)),
      keyLight: key?.visible === true,
      icons: icons.length,
      gizmo: game.scene.getObjectByName('waica:editor-gizmo') !== undefined,
      camera: game.camera.position.toArray(),
    }
  }, { entity: name, keyLight: KEY_LIGHT })
}

/** Shoots the stage with a reversible change applied to it in the page (`apply` and `undo` both take `arg`), then undoes it. */
async function shotWith(page, { apply, undo, arg }) {
  await page.evaluate(apply, arg)
  const shot = await canvasShot(page)
  await page.evaluate(undo, arg)
  return shot
}

/** The Knight drawn, and framed: its pixels (it shown against it hidden) fill the middle of the view. */
async function knightFramed(page, inspector, base) {
  const hidden = await shotWith(page, {
    apply: () => { globalThis.__waicaEditor.viewportGame().find('player').node.visible = false },
    undo: () => { globalThis.__waicaEditor.viewportGame().find('player').node.visible = true },
  })
  const model = await inspector.evaluate(diffBoxInPage, { left: base, right: hidden })
  return { model, empty: hidden }
}

/** What the stage's key light adds: the Knight with it against the Knight with it at intensity 0. */
async function keyLightShading(page, inspector, base) {
  const unlit = await shotWith(page, {
    apply: (keyLight) => {
      const light = globalThis.__waicaEditor.viewportGame().scene.getObjectByName(keyLight)
      light.userData.intensity = light.intensity
      light.intensity = 0
    },
    undo: (keyLight) => {
      const light = globalThis.__waicaEditor.viewportGame().scene.getObjectByName(keyLight)
      light.intensity = light.userData.intensity
    },
    arg: KEY_LIGHT,
  })
  return inspector.evaluate(diffBoxInPage, { left: base, right: unlit })
}

/** What the helpers draw on the stage (the Knight's collider): the view with them against it without, through the 👁 toggle. */
async function helpersDrawn(page, inspector, base) {
  const toggle = page.getByTitle('Show helpers', { exact: true })
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true', 'the helpers start shown')
  await toggle.click()
  const without = await canvasShot(page)
  await toggle.click()
  // The helpers are drawn again from the next frame on.
  await frames(page, 2)
  const collider = await page.evaluate(() => {
    const shown = []
    globalThis.__waicaEditor.viewportGame().scene.traverseVisible((object) => {
      if (object.name === 'waica:editor-collider') shown.push(object.name)
    })
    return shown.length
  })
  assert.equal(collider, 1, "the Knight's collider must be drawn as a helper on its stage")
  return inspector.evaluate(diffBoxInPage, { left: base, right: without })
}

/** What the grid draws on the stage: the view with it against it without, through the grid toggle. */
async function gridDrawn(page, inspector, base) {
  const toggle = page.getByTitle('Show grid', { exact: true })
  await toggle.click()
  const without = await canvasShot(page)
  await toggle.click()
  return inspector.evaluate(diffBoxInPage, { left: base, right: without })
}

/** A middle drag orbits the stage's Editor Camera, writing nothing. */
async function orbitStage(page) {
  const camera = () => page.evaluate(() => globalThis.__waicaEditor.viewportGame().camera.position.toArray())
  const before = await camera()
  const box = await page.locator('.ed-viewport canvas').boundingBox()
  const start = { x: box.x + box.width * 0.7, y: box.y + box.height * 0.5 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(start.x + ORBIT_PX, start.y - 20, { steps: 10 })
  await page.mouse.up({ button: 'middle' })
  const after = await camera()
  assert.notDeepEqual(after, before, 'a middle drag must orbit the stage')
  return { before, after }
}

/** The stage's Knight Animator, as the Runtime Snapshot reports it. */
const knightAnimator = (page) =>
  page.evaluate(() => globalThis.__waicaEditor.viewportGame().find('player').components.find((component) => component.constructor.componentName === 'Animator').inspectState())

/** The Locomotion card's slider at its maximum plays the blend on the prefab itself: Running_A's weight rises frame after frame. */
async function previewBlendOnPrefab(page) {
  const card = page.getByRole('group', { name: 'Blend Locomotion' })
  await card.waitFor({ timeout: 10_000 })
  const slider = card.getByRole('slider', { name: 'Preview speed' })
  assert.equal(await slider.isDisabled(), false, "the prefab's blend slider must be on, on a 3D stage")
  await slider.fill(await slider.getAttribute('max'))
  const running = []
  for (let frame = 0; frame < PREVIEW_FRAMES; frame += 1) {
    await frames(page, 1)
    const state = await knightAnimator(page)
    assert.equal(state.current, 'Locomotion', 'the preview must play Locomotion on the prefab')
    running.push(state.weights?.Running_A ?? 0)
    if (running.at(-1) >= 1) break
  }
  const rises = running.filter((weight, index) => index > 0 && weight > running[index - 1]).length
  assert.ok(rises >= 3, `Running_A must weigh more frame after frame on the stage; ${JSON.stringify(running)}`)
  return { running }
}

/** The Animator card's clip preview plays a clip of the glb on the prefab. */
async function previewClipOnPrefab(page) {
  await page.getByRole('combobox', { name: 'Preview clip' }).selectOption('Jump_Start')
  let state = null
  for (let frame = 0; frame < PREVIEW_FRAMES; frame += 1) {
    await frames(page, 1)
    state = await knightAnimator(page)
    if ((state.weights?.Jump_Start ?? 0) >= 1) break
  }
  assert.equal(state.current, 'Jump_Start', 'the clip preview must play the clip on the prefab')
  assert.ok((state.weights?.Jump_Start ?? 0) >= 0.99, `the clip must take the whole pose; ${JSON.stringify(state.weights)}`)
  await page.getByRole('combobox', { name: 'Preview clip' }).selectOption('')
  return { weights: state.weights }
}

/** The pixel claims, asserted where the frame draws. */
function assertKnightPixels({ model, light, helpers, grid, orbit, preview, blade }) {
  assert.ok(model.count >= MIN_MODEL_PIXELS, `the Knight must be drawn on its stage: ${model.count} pixels`)
  const { minX, minY, maxX, maxY } = model.box
  const center = { x: (minX + maxX) / 2 / model.width, y: (minY + maxY) / 2 / model.height }
  assert.ok(Math.abs(center.x - 0.5) <= MAX_CENTER_OFFSET && Math.abs(center.y - 0.5) <= MAX_CENTER_OFFSET, `the stage must frame the Knight in the middle; ${JSON.stringify(model)}`)
  assert.ok((maxY - minY) / model.height >= MIN_FRAMED_HEIGHT, `the framed Knight must fill the view's height; ${JSON.stringify(model)}`)
  assert.ok(light.count >= MIN_LIGHT_PIXELS, `the stage's key light must shade the Knight: ${light.count} pixels`)
  assert.ok(helpers.count >= MIN_HELPER_PIXELS, `the Knight's collider must be drawn: ${helpers.count} pixels`)
  assert.ok(grid.box !== null && grid.box.maxY / grid.height >= MIN_GRID_REACH, `the grid must be drawn down to the bottom of the view; ${JSON.stringify(grid)}`)
  assert.ok(orbit.count >= MIN_CHANGED_PIXELS, `orbiting must change the stage: ${orbit.count} pixels`)
  assert.ok(preview.count >= MIN_CHANGED_PIXELS, `the blend must pose the Knight: ${preview.count} pixels`)
  assert.ok(blade.count >= MIN_BLADE_PIXELS, `the skeleton's blade must be drawn on its stage: ${blade.count} pixels`)
}

/** The torch's stage: it brings its own PointLight, so it is lit by that alone, with its icon and its flame's shown. */
async function torchStage({ page, inspector, helpers, label, includeShadows }) {
  const torch = await openStage(page, 'torch')
  assert.deepEqual(torch.lights, ['PointLight'], 'the torch brings its own PointLight')
  assert.equal(torch.keyLight, false, 'the stage leaves a prefab with a light to its own light')
  assert.equal(torch.icons, 2, "the torch's PointLight and its flame show their icons on the stage")
  await helpers.keepScreenshot(`${label}-prefab-stage-torch.png`, await canvasShot(page))
  const groundShadow = includeShadows ? await torchGround({ page, inspector, capture: canvasShot }) : undefined
  return { ...torch, groundShadow }
}

/** Runs in the editor's page: who hangs from whom, how far from the feet, and how the selection and camera show the group. */
function skeletonGroupInPage() {
  const game = globalThis.__waicaEditor.viewportGame()
  const root = game.find('skeleton')
  const [sword, blade, guard] = ['Sword', 'Blade', 'Guard'].map((name) => game.find(name))
  let boxed = false
  game.scene.traverseVisible((object) => { boxed ||= object.name === 'waica:editor-selection' })
  const inView = (entity) => {
    const at = game.worldToScreen(entity.position)
    const { clientWidth, clientHeight } = globalThis.document.querySelector('.ed-viewport canvas')
    return at !== null && at.x > 0 && at.y > 0 && at.x < clientWidth && at.y < clientHeight
  }
  return {
    hangs: [sword?.parent === root, blade?.parent === sword, guard?.parent === sword],
    reach: sword.position.distanceTo(root.position),
    boxed,
    framed: inView(blade) && inView(guard) && inView(root),
  }
}

/** Records which entities submit polygons to the selection mask, not just whether the overlay runs. */
async function outlinedStageEntities() {
  const game = globalThis.__waicaEditor.viewportGame()
  const { renderer } = game
  const owners = new Map()
  for (const entity of game.entities) entity.node.traverse((node) => owners.set(node, entity.name))
  const outlined = new Set()
  const draw = renderer.renderObject
  renderer.renderObject = function (...args) {
    const [object, scene] = args
    if (scene === game.scene && renderer.getRenderTarget()?.depthBuffer === false) outlined.add(owners.get(object) ?? '(helper)')
    return draw.apply(this, args)
  }
  try {
    await new Promise((resolve) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)))
  } finally {
    renderer.renderObject = draw
  }
  return [...outlined]
}

/** The skeleton's stage: the prefab and its sword are drawn and framed together; only the selected Model is outlined. */
async function skeletonStage({ page, inspector, helpers, label }) {
  const before = await readText(page, SKELETON_PREFAB_PATH)
  const skeleton = await openStage(page, 'skeleton')
  assert.deepEqual(skeleton.entities, ['skeleton', 'Sword', 'Blade', 'Guard'], 'the stage shows the prefab with the children it holds')
  // The four torches of the scene list their flame too, above the swords.
  const rows = (await page.locator('button.ed-x-item.is-prefab-child').allTextContents()).filter((row) => row !== '◇Flame')
  assert.deepEqual(rows.slice(0, 3), ['🦴Swordhandslot.r', '◇Blade', '◇Guard'], `the Explorer must list the children under the open prefab; ${JSON.stringify(rows)}`)
  const group = await page.evaluate(skeletonGroupInPage)
  assert.deepEqual(group.hangs, [true, true, true], 'the Sword must hang from the skeleton, and the Blade and the Guard from the Sword')
  assert.ok(group.reach > 0.2 && group.reach < 2, `the sword must sit in the skeleton's hand, off its feet; ${JSON.stringify(group)}`)
  assert.ok(!group.boxed && group.framed, `there is no fallback box, but framing still takes in the sword; ${JSON.stringify(group)}`)
  assert.deepEqual(await page.evaluate(outlinedStageEntities), ['skeleton'], 'the selection mask includes the skeleton but none of its unselected sword meshes')
  const base = await canvasShot(page)
  await helpers.keepScreenshot(`${label}-prefab-stage-skeleton.png`, base)
  const hidden = await shotWith(page, {
    apply: () => { globalThis.__waicaEditor.viewportGame().find('Blade').node.visible = false },
    undo: () => { globalThis.__waicaEditor.viewportGame().find('Blade').node.visible = true },
  })
  const blade = await inspector.evaluate(diffBoxInPage, { left: base, right: hidden })
  await page.waitForTimeout(SAVE_SETTLE_MS)
  assert.equal(await readText(page, SKELETON_PREFAB_PATH), before, "the stage must leave the skeleton's prefab byte for byte")
  return { skeleton, group, blade }
}

/** The Knight's historical captures have no receiver or self-shadow from the key light. */
async function knightStage({ page, inspector, helpers, label, includeShadows }, { knight, prefabBefore }) {
  assert.deepEqual(knight.entities, ['player'], 'the stage shows the prefab alone')
  assert.equal(knight.keyLight, true, 'the stage lights a prefab that brings no light')
  assert.equal(knight.gizmo, false, 'the stage has no gizmo: a prefab has no pose of its own')
  assert.equal(knight.icons, 0, 'the stage shows no scene camera icon')
  assert.notDeepEqual(knight.camera, STAGE_START, 'the stage frames the Knight once its Model has a size')

  const base = await canvasShot(page)
  await helpers.keepScreenshot(`${label}-prefab-stage-knight.png`, base)
  const { model, empty } = await knightFramed(page, inspector, base)
  const groundShadow = includeShadows ? await knightGround({ page, inspector, capture: canvasShot, off: base, empty, model }) : undefined
  const light = await keyLightShading(page, inspector, base)
  const helperPixels = await helpersDrawn(page, inspector, base)
  const grid = await gridDrawn(page, inspector, base)
  const camera = await orbitStage(page)
  const orbited = await canvasShot(page)
  const blend = await previewBlendOnPrefab(page)
  const posed = await canvasShot(page)
  await helpers.keepScreenshot(`${label}-prefab-stage-knight-running.png`, posed)
  const clip = await previewClipOnPrefab(page)
  await page.waitForTimeout(SAVE_SETTLE_MS)
  assert.equal(await readText(page, PLAYER_PREFAB_PATH), prefabBefore, "the stage's navigation and previews must leave the Knight's prefab byte for byte")

  const orbit = await inspector.evaluate(diffBoxInPage, { left: base, right: orbited })
  const preview = await inspector.evaluate(diffBoxInPage, { left: orbited, right: posed })
  return { knight: { ...knight, groundShadow }, camera, blend, clip, pixels: { model, light, helpers: helperPixels, grid, orbit, preview } }
}

/** The flow on either Render Backend; the new ground pixels only run when shadows are requested. */
export async function runPrefabStageFlow({ page, includeShadows = true, ...rest }) {
  const stages = await withStageGroundOff(page, async () => {
    const prefabBefore = await readText(page, PLAYER_PREFAB_PATH)
    const knight = await openStage(page, 'player')
    const context = { page, includeShadows, ...rest }
    const { pixels: knightPixels, ...report } = await knightStage(context, { knight, prefabBefore })
    const torch = await torchStage(context)
    const { blade, ...skeleton } = await skeletonStage(context)
    const pixels = { ...knightPixels, blade }
    assertKnightPixels(pixels)
    const { grid } = pixels
    return { ...report, torch, skeleton, gridReach: grid.box ? grid.box.maxY / grid.height : 0, pixels: Object.fromEntries(Object.entries(pixels).map(([key, value]) => [key, value.count])) }
  })
  await page.getByTitle('Back to the scene', { exact: true }).click()
  return stages
}
