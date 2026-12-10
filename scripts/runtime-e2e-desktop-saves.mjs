// Issue #300, for runtime-e2e-desktop.mjs: the packaged app keeps its saves as
// files in its user-data folder, and boots from the autosave after a relaunch.
// The touch is the banner's own onCollide, so the check needs no walking.
import assert from 'node:assert/strict'
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'

/** The auto slot's Save as the engine writes it after the Knight touched `name`. */
const touched = (name) => [{ path: [name], components: { Checkpoint: { active: true } } }]

/** Touching an autosaving banner writes the auto slot through the preload, into <userData>/saves/auto.json. */
export async function assertAutosaves({ app, userData }, page, spec) {
  const saved = await page.evaluate(async (entityName) => {
    const { game } = globalThis.__waica
    const checkpoint = game.find(entityName).components.find((component) => component.constructor.componentName === 'Checkpoint')
    checkpoint.onCollide(game.find('Player'))
    const save = await game.saves.read()
    return { slots: await game.saves.slots(), entities: save?.entities ?? null }
  }, spec.checkpoint.name)
  assert.deepEqual(saved, { slots: ['auto'], entities: touched(spec.checkpoint.name) }, 'touching an autosaving checkpoint must write the auto slot')
  const mainUserData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  // Real paths: on macOS the temporary folder is under /var, a link to /private/var, and Electron answers the resolved one.
  assert.equal(await realpath(mainUserData), await realpath(userData), 'the app must keep its user data where --user-data-dir points')
  const file = path.join(userData, 'saves', 'auto.json')
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).entities, touched(spec.checkpoint.name), 'the save must be a file in <userData>/saves')
  return { slots: saved.slots, file: path.relative(userData, file) }
}

/** After a relaunch over the same user data: the saved banner is active and the Knight stands at its spawn point. */
export async function resumedAtCheckpoint(page, spec) {
  // The fixture hands the Game over before the boot's load(), a real read over IPC: wait until it put a scene on screen.
  await page.waitForFunction(() => typeof globalThis.__waica?.game.sceneName === 'string', null, { timeout: 30_000 })
  const resumed = await page.evaluate((entityName) => {
    const { game } = globalThis.__waica
    const { x, z } = game.find('Player').position
    const checkpoint = game.find(entityName).components.find((component) => component.constructor.componentName === 'Checkpoint')
    return { scene: game.sceneName, x, z, active: checkpoint.active }
  }, spec.checkpoint.name)
  assert.equal(resumed.scene, 'main')
  assert.equal(resumed.active, true, 'the saved checkpoint must be active after a relaunch')
  const { x, z } = spec.checkpoint.spawn
  assert.ok(Math.hypot(resumed.x - x, resumed.z - z) < 0.5, `the Knight must start at the saved checkpoint: ${JSON.stringify(resumed)}`)
  return resumed
}
