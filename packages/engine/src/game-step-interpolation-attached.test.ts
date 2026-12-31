// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import { Light } from './components/light.js'
import { RigidBody } from './components/rigid-body.js'
import type { YSortParticipant } from './render-sort.js'
import type { SceneJson } from './scene.js'
import { fakeRendering } from './test-renderer.js'
import { atStepEnd, drawnAt, play, useStepInterpolationEnvironment, type Shot } from './test-step-interpolation.js'
import { defined, match } from './test-support.js'

// Issue #411: what is drawn with an entity follows its drawn position, so
// nothing comes apart from its body.

useStepInterpolationEnvironment()

const RUN: SceneJson = {
  waicaScene: 3,
  camera: { position: [0, 0], zoom: 12 },
  entities: [
    { name: 'Hero', components: [{ type: 'Runner', props: { dx: 0.3 } }] },
    { name: 'Lamp', parent: 'Hero', position: [1, 0.5] },
    { name: 'Hat', position: [5, 2] },
  ],
}

const offsetOf = (name: string) => (shot: Shot): number => drawnAt(name)(shot).x - drawnAt('Hero')(shot).x

it.each([undefined, 'isometric' as const])('keeps a child on its drawn body, also as the body turns around (projection: %s)', async (projection) => {
  const show = await play({ ...RUN, ...(projection ? { render: { projection } } : {}) })
  const { game } = show
  // An isometric mirror swaps the child's logical axes (ADR 0063): (1, 0.5) stands at x 0.5 on the screen.
  const side = projection ? 0.5 : 1
  expect(show.frames(24).map(offsetOf('Lamp'))).toEqual(Array.from({ length: 24 }, () => match.closeTo(side, 9)))

  atStepEnd(game, () => {
    defined(game.find('Hero')).scale.x = -1
  })
  const offsets = show.frames(12).map(offsetOf('Lamp'))

  const turned = offsets.findIndex((offset) => offset < 0)
  expect(turned).toBeGreaterThanOrEqual(0)
  expect(offsets).toEqual(offsets.map((_, index) => match.closeTo(index < turned ? side : -side, 9)))
})

it('goes on drawing a child between two steps as it gets a Rigid Body, which does nothing in a 2D scene', async () => {
  const show = await play(RUN)
  const lamp = defined(show.game.find('Lamp'))
  show.frames(24)

  lamp.add(RigidBody)

  expect(lamp.stepMotion.isCut).toBe(false)
})

it('puts what attaches to a body on its drawn place from that frame on', async () => {
  const show = await play(RUN)
  const { game } = show
  const [hero, hat] = [defined(game.find('Hero')), defined(game.find('Hat'))]
  show.frames(31)
  atStepEnd(game, () => {
    hat.position.set(0, 1, 0)
    hat.attach(hero, { keep: 'local' })
  })
  const attached: Shot[] = []
  while (attached.length < 8) {
    const shots = show.frames(1)
    if (hat.parent) attached.push(...shots)
  }
  expect(attached.map(offsetOf('Hat'))).toEqual(attached.map(() => match.closeTo(0, 9)))
})

/** Takes part in the y-sort and remembers the z it was given. */
class Standing extends Component implements YSortParticipant {
  static override componentName = 'Standing'
  readonly layer = 0
  z = 0
  setSortZ(z: number): void {
    this.z = z
  }
}

it('sorts by the drawn y', async () => {
  const show = await play({
    waicaScene: 3,
    render: { sort: 'y' },
    entities: [
      { name: 'Hero', components: [{ type: 'Runner', props: { dy: 1 } }, { type: 'Standing' }] },
      { name: 'Rock', position: [0, 9.5], components: [{ type: 'Standing' }] },
    ],
  }, { Standing })
  const zOf = (name: string): number => defined(defined(show.game.find(name)).get(Standing)).z

  const inFront = Array.from({ length: 30 }, () => {
    const [shot] = show.frames(1)
    const isLower = drawnAt('Hero')(defined(shot)).y < 9.5
    expect(zOf('Hero') > zOf('Rock')).toBe(isLower)
    return isLower
  })
  expect(new Set(inFront)).toEqual(new Set([true, false]))
})

it('lights and anchors a piece from the drawn place', async () => {
  const show = await play({ ...RUN, render: { lighting: { ambient: { intensity: 0.5 } } } }, { Light })
  const { game } = show
  const hero = defined(game.find('Hero'))
  const light = hero.add(Light)
  game.ui.define('tag', '<b>tag</b>')
  const tag = game.ui.attach('tag', hero)
  const shoot = fakeRendering.onRender
  let lit = Number.NaN
  fakeRendering.onRender = (scene, camera) => {
    shoot?.(scene, camera)
    lit = light.field().x
  }
  show.frames(12)

  let behind = 0
  for (let count = 0; count < 12; count += 1) {
    const [shot] = show.frames(1)
    const { x } = drawnAt('Hero')(defined(shot))
    expect(lit).toBe(x)
    const { host } = defined(tag.element).getRootNode() as ShadowRoot
    // 360 px over 12 units: 30 px each, from the middle of a 640 px canvas, on a whole pixel.
    expect(Math.abs(Number.parseFloat((host as HTMLElement).style.left) - (320 + x * 30))).toBeLessThan(0.51)
    if (x < hero.position.x - 0.01) behind += 1
  }
  expect(behind).toBeGreaterThan(6)
})
