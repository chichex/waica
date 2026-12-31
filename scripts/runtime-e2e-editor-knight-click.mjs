// The editor-3d leg's click on the Knight (issue #446). A Model hangs its glb's (empty) root
// at once and every Game loads the glb again, so a click that comes before the glb meets the
// ground. aimAtKnight waits for the Knight on screen, and knightClickReport tells what a
// failed click met: the editor is read at the click's pointerdown and again when the wait for
// the selection runs out.

/** How long the Knight may take to load and draw: what openProject gives the Game before it. */
const DRAWN_TIMEOUT_MS = 30_000

/**
 * Runs in the page (self-contained, as page.evaluate needs): leaves in `__waicaKnight` what
 * reads the Knight in the live viewport. `world` is the point of its body the click aims at.
 */
function installProbe(world) {
  const { document, __waicaEditor: hook } = globalThis
  globalThis.__waicaKnight = {
    /** The Game the Knight was last measured in, and what the first press after installWatch met. */
    measured: null,
    press: null,
    canvasBox: () => document.querySelector('.ed-viewport canvas').getBoundingClientRect(),
    /** Whether `game` has the Knight, its glb and a frame that drew it. */
    // The editor puts an icon on a Model with no mesh when it builds the Game, and drops it on the first
    // frame that finds one (viewport-3d-icons.ts): loaded with no icon there, a frame ran with the Knight.
    look(game) {
      const player = game.find('Player')
      if (!player) return 'not in the scene'
      let loaded = false
      player.node.traverse((object) => { loaded ||= object.isMesh === true })
      if (!loaded) return 'not loaded'
      const icon = game.scene.children.some((child) => child.name === 'waica:editor-icon' && child.visible && child.position.distanceTo(player.position) < 0.001)
      return icon ? 'loaded, not drawn yet' : 'drawn'
    },
    /** Where `world` is drawn, in page px; null out of view. */
    place(game) {
      const at = game.worldToScreen(world)
      const box = this.canvasBox()
      return at && { x: box.x + at.x, y: box.y + at.y }
    },
    /** What a click at `at` picks, by the pick a real click runs. */
    picked(at) {
      const pick = hook.viewportPick(at.x, at.y)
      return pick ? (pick.entity?.name ?? pick.entity ?? 'the ground') : 'nothing'
    },
  }
}

/** Runs in the page, after installProbe: adds the `state` a failure message shows, and reads it at the next press. */
function installWatch() {
  const { document, __waicaEditor: hook, __waicaKnight: probe } = globalThis
  probe.state = (at) => {
    const inspector = [...document.querySelectorAll('.ed-ins-ctx-name, .ed-ins-ctx-badge')].map((part) => part.textContent).join(', ')
    const game = hook.viewportGame()
    if (!game) return { inspector, game: 'none' }
    const { width, height } = probe.canvasBox()
    return {
      inspector,
      ...(at && { picked: probe.picked(at) }),
      knight: probe.look(game),
      knightAt: probe.place(game),
      // Null until the Knight was measured.
      sameGame: probe.measured && game === probe.measured,
      // The time of the loop's last frame: a number once one has run.
      started: typeof game.lastTime === 'number',
      canvas: { width, height },
    }
  }
  globalThis.addEventListener('pointerdown', (event) => {
    const { localName, classList } = event.target
    probe.press = { target: [localName, ...classList].join('.'), ...probe.state({ x: event.clientX, y: event.clientY }) }
  }, { capture: true, once: true })
}

/** Runs in the page: where to click the Knight, measured in a Game that has drawn it; null while none has. */
function measureDrawnKnight() {
  const { __waicaEditor: hook, __waicaKnight: probe } = globalThis
  const game = hook.viewportGame()
  if (!game || probe.look(game) !== 'drawn') return null
  probe.measured = game
  return probe.place(game)
}

/** The Knight's page point, once a frame has drawn it. */
async function drawnKnight(page) {
  try {
    const point = await page.waitForFunction(measureDrawnKnight, null, { timeout: DRAWN_TIMEOUT_MS })
    return await point.jsonValue()
  } catch (error) {
    throw new Error(`a click on the Knight must show the Player in the Inspector, but there was no drawn Knight to click; ${await knightClickReport(page)}`, { cause: error })
  }
}

/**
 * Moves the mouse onto the Knight's `world` point once a frame has drawn it, and returns where
 * that is in page px. A drawn Knight also means that opening the project rebuilds the Game no
 * more: its glb resolves only through the art scan, so a Game from before the scan never draws
 * it, and the epoch bump of applyLoadedProject lands in the commit that opens the scene.
 *
 * Should the live Game still not be the one measured, the Knight is measured again. That check
 * and the caller's click are separate trips to the page, so it narrows the window and does not
 * close it. Accepted risk: a rebuild in between would lose the click, nothing is known to cause
 * one there, and the failure message would show it (`sameGame: false` at the press).
 */
export async function aimAtKnight(page, world) {
  await page.evaluate(installProbe, world)
  await page.evaluate(installWatch)
  let at
  do {
    at = await drawnKnight(page)
    await page.mouse.move(at.x, at.y)
  } while (await page.evaluate(() => globalThis.__waicaEditor.viewportGame() !== globalThis.__waicaKnight.measured))
  return at
}

/** What the click at `at` met and what the editor shows now, as JSON for a failure message; without `at`, there was no click yet. */
export async function knightClickReport(page, at) {
  const read = await page.evaluate((point) => {
    const probe = globalThis.__waicaKnight
    if (!probe) return { press: 'unknown: the page was reloaded since' }
    return { ...(point && { press: probe.press ?? 'no pointerdown reached the page' }), now: probe.state(point) }
  }, at).catch((error) => ({ unreadable: String(error) }))
  return JSON.stringify({ click: at, ...read })
}
