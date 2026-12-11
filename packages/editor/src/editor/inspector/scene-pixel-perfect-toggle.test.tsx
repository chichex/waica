// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { SceneJson } from '@waica/engine'
import { setRenderProp } from '../../scene/ops'
import { SceneInspector } from './SceneInspector'

afterEach(cleanup)

const BARE: SceneJson = { waicaScene: 3, entities: [] }

/** The Pixel-perfect checkbox, found by its accessible name. */
function pixelPerfectToggle(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>('checkbox', { name: 'Pixel-perfect' })
}

/** The inspector over a live scene, committing each render toggle through the editor's own op. */
function Harness({ initial, onScene }: { initial: SceneJson; onScene: (scene: SceneJson) => void }) {
  const [scene, setScene] = useState(initial)
  return (
    <SceneInspector
      scene={scene}
      onRenderProp={(key, value) => {
        const next = setRenderProp(scene, key, value)
        onScene(next)
        setScene(next)
      }}
    />
  )
}

it('offers Pixel-perfect after the isometric projection, off by default, with help text (ADR 0040)', () => {
  render(<SceneInspector scene={BARE} onRenderProp={vi.fn()} />, { reactStrictMode: true })

  expect(pixelPerfectToggle().checked).toBe(false)
  const toggles = screen.getAllByRole('checkbox').map((box) => box.getAttribute('data-testid'))
  expect(toggles.indexOf('pixel-perfect-toggle')).toBe(toggles.indexOf('isometric-toggle') + 1)
  expect(screen.getByText(/Draws the camera from whole pixels/).textContent).toContain('scaled by whole numbers')
})

it('writes render.pixelPerfect: true when turned on and removes it when turned off (ADR 0040)', async () => {
  const scenes: SceneJson[] = []
  render(<Harness initial={{ ...BARE, render: { sort: 'y' } }} onScene={(scene) => scenes.push(scene)} />, { reactStrictMode: true })
  const user = userEvent.setup()

  await user.click(pixelPerfectToggle())
  expect(scenes.at(-1)?.render).toEqual({ sort: 'y', pixelPerfect: true })
  expect(pixelPerfectToggle().checked).toBe(true)

  await user.click(pixelPerfectToggle())
  expect(scenes.at(-1)?.render).toEqual({ sort: 'y' })
  expect(pixelPerfectToggle().checked).toBe(false)
})

it('is not offered in a 3D scene, where the option means nothing (ADR 0040)', () => {
  render(<SceneInspector scene={{ ...BARE, render: { space: '3d' } }} onRenderProp={vi.fn()} />, { reactStrictMode: true })

  expect(screen.queryByRole('checkbox', { name: 'Pixel-perfect' })).toBeNull()
})
