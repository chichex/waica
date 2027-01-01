// @vitest-environment happy-dom
import * as THREE from 'three/webgpu'
import { expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { GltfModelBackend } from './assets/model-backend.js'
import { Component } from './component.js'
import { Animator } from './components/animator.js'
import { Model } from './components/model.js'
import { StateMachine } from './state/state-machine.js'
import { bonesOf, rigEntity, serveRig } from './test-rig.js'
import { drawnMeshes } from './test-sprite-batches.js'
import { useStepInterpolationEnvironment } from './test-step-interpolation.js'
import { onDraw, play3d } from './test-step-interpolation-3d.js'
import { defined } from './test-support.js'

// Issue #559: what a game hangs under an animated Model in the middle of play
// is drawn between its two poses like the rest of the skeleton (ADR 0074).

useStepInterpolationEnvironment()

/** The game's own code: once the string is out, it hangs it from the rig's left leg and moves it in every update. */
class Bowman extends Component {
  static override componentName = 'Bowman'
  static override updateAfter: readonly string[] = ['Animator']
  readonly string = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
  isOut = false
  override onUpdate(): void {
    if (!this.isOut) return
    if (!this.string.parent) defined(bonesOf(this.entity)[1]).add(this.string)
    this.string.position.x += 0.1
  }
}

it('draws what a component hangs from a bone between its two poses, from its first whole step there', async () => {
  serveRig()
  const { name, components } = rigEntity('Hero', { initialClip: 'walk' })
  const entities = [{ name, components: [...defined(components), { type: 'Bowman' }] }]
  const show = await play3d({ entities }, { Model, Animator, StateMachine, Bowman }, { models: new GltfModelBackend() })
  const { game } = show
  await game.assets.ready()
  const bowman = defined(defined(game.find('Hero')).get(Bowman))
  const { string } = bowman
  let step = 0
  game.onUpdate(() => {
    step += 1
  })
  let drawn = 0
  onDraw(() => {
    // As three does the first time it draws a skinned mesh: the fake renderer draws nothing.
    for (const mesh of drawnMeshes(game)) {
      if (mesh instanceof THREE.SkinnedMesh && mesh.boundingSphere === null) mesh.computeBoundingSphere()
    }
    drawn = string.position.x
  })
  show.frames(12)
  const firstStep = step + 1

  bowman.isOut = true
  const shown = Array.from({ length: 12 }, () => {
    const { fraction } = defined(show.frames(1)[0])
    return { step, fraction, drawn, read: string.position.x }
  }).filter((frame) => frame.step >= firstStep)

  expect(new Set(shown.map((frame) => frame.step)).size).toBeGreaterThan(3)
  for (const frame of shown) {
    // It stands 0.1 further after each update, and the game reads that after the draw too.
    expect(frame.read).toBeCloseTo((frame.step - firstStep + 1) * 0.1, 9)
    if (frame.step === firstStep) expect(frame.drawn).toBe(frame.read)
    else expect(frame.drawn).toBeCloseTo(frame.read - 0.1 * (1 - frame.fraction), 9)
  }
})
