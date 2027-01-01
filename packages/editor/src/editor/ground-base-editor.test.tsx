// @vitest-environment happy-dom
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) => (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)
vi.mock('@monaco-editor/react', async () => (await import('./test-editor-stubs')).monacoStubModule())
vi.mock('./play-runner', async () => (await import('./test-editor-stubs')).playRunnerStubModule())

import { groundEntity } from '../../../engine/src/assets/test-heightmap'
import type { MemFS } from '../fs/project-fs'
import { MAIN } from './test-editor-harness'
import { installGroundEditorTest, live, openGround, project, savedGround, savedScene } from './test-ground-editor'

installGroundEditorTest()

const undo = '{Control>}z{/Control}'
const groundNumbers = [
  ['texturePeriod', 'Ground texture period'],
  ['width', 'Ground width'],
  ['length', 'Ground length'],
  ['maxHeight', 'Ground maximum height'],
] as const

type GroundNumber = (typeof groundNumbers)[number][0]
const periodField = () => screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Ground texture period' })

async function expectNumber(fs: MemFS, names: string[], [key, expected]: [GroundNumber, number]): Promise<void> {
  const scene = await savedScene(fs)
  for (const name of names) {
    expect(scene.entities.find((entity) => entity.name === name)?.components?.[0]?.props?.[key]).toBe(expected)
  }
  await vi.waitFor(() => expect(names.map((name) => live(name)?.[key])).toEqual(names.map(() => expected)))
}

describe.each([1, 2])('editing %i selected grounds', (count) => {
  it.each(groundNumbers)('replaces %s with one confirmed edit', async (key, label) => {
    const names = count === 1 ? ['Ground'] : ['Ground', 'Other ground']
    const fs = await project(names.map((name) => groundEntity(name, { [key]: 1 })))
    const { user } = await openGround(fs)
    if (count === 2) fireEvent.click(screen.getByRole('button', { name: /Other ground$/ }), { ctrlKey: true })
    const input = screen.getByRole<HTMLInputElement>('spinbutton', { name: label })
    const select = vi.spyOn(input, 'select')
    await user.click(input)
    expect(select).toHaveBeenCalled()
    await user.keyboard('25')
    expect(input.value).toBe('25')
    await expectNumber(fs, names, [key, 1])
    await user.keyboard(count === 1 ? '{Enter}' : '{Tab}')
    await expectNumber(fs, names, [key, 25])
    await user.click(screen.getByText('Inspector', { exact: true }))
    await user.keyboard(undo)
    await expectNumber(fs, names, [key, 1])
  })
})

it('confirms each native spinner change before blur and undoes the steps separately', async () => {
  const fs = await project([groundEntity('Ground', { texturePeriod: 1 })])
  const { user } = await openGround(fs)
  const input = periodField()
  await user.click(input)
  for (const next of [1.1, 1.2]) {
    fireEvent.input(input, { target: { value: String(next) } })
    fireEvent.change(input)
    await expectNumber(fs, ['Ground'], ['texturePeriod', next])
    expect(document.activeElement).toBe(input)
  }
  await user.tab()
  await user.click(screen.getByText('Inspector', { exact: true }))
  await user.keyboard(undo)
  await expectNumber(fs, ['Ground'], ['texturePeriod', 1.1])
  await user.keyboard(undo)
  await expectNumber(fs, ['Ground'], ['texturePeriod', 1])
})

it.each(['0', '-2'])('explains why a base texture period of %s is not saved on a prefab instance', async (value) => {
  const fs = await project([{ name: 'Ground', prefab: 'objects/hill' }], { prefab: { texturePeriod: 1 } })
  const { user } = await openGround(fs)
  const input = periodField()
  await user.click(input)
  fireEvent.input(input, { target: { value } })
  await user.keyboard('{Enter}')
  const alert = screen.getByRole('alert')
  expect(alert.textContent).toBe('Texture period must be positive.')
  expect(input.getAttribute('aria-describedby')).toBe(alert.id)
  expect((await savedGround(fs))?.overrides).toBeUndefined()
  expect(live()?.texturePeriod).toBe(1)
})

it('switches an inherited base texture to white in one edit', async () => {
  const texture = 'src/art/rock.png'
  const fs = await project([{ name: 'Ground', prefab: 'objects/hill' }], { prefab: { texture } })
  const { user } = await openGround(fs)
  await user.click(screen.getByRole('button', { name: 'Use color' }))
  expect((await savedGround(fs))?.overrides).toEqual({ Model: { color: 0xffffff } })
  await vi.waitFor(() => expect(live()?.texture).toBeUndefined())
  await user.keyboard(undo)
  expect((await savedGround(fs))?.overrides).toBeUndefined()
  await vi.waitFor(() => expect(live()?.texture).toBe(texture))
})

it('opens a prefab ground whose Model override is null', async () => {
  const fs = await project([], { prefab: { color: 7 } })
  await fs.writeText(MAIN, JSON.stringify({ waicaScene: 3, render: { space: '3d' }, entities: [
    { name: 'Ground', prefab: 'objects/hill', overrides: { Model: null } },
  ] }))
  await openGround(fs)
  expect(screen.getByRole('region', { name: 'Ground materials' })).toBeDefined()
  await vi.waitFor(() => {
    expect(live()?.color).toBe(7)
    expect(live()?.root?.children).toHaveLength(1)
  })
  expect((await savedGround(fs))?.overrides).toEqual({ Model: null })
})

it('rejects a height-only PNG as a weight map without replacing inherited rules', async () => {
  const groundMaterials = { layers: [{ color: 7, rule: { slopeAbove: 17 } }] }
  const fs = await project([{ name: 'Ground', prefab: 'objects/hill' }], { prefab: { groundMaterials } })
  const before = await fs.readText(MAIN)
  const { user } = await openGround(fs)
  await user.click(screen.getByRole('button', { name: 'Choose weight image…' }))
  await user.click(screen.getByTitle('served.png'))
  const alert = await screen.findByRole('alert')
  expect(alert.closest('[data-ground-field="weightMap"]')).not.toBeNull()
  expect(alert.textContent).toBe('Ground on "Ground": "/served.png": expected a non-interlaced 8- or 16-bit RGB or RGBA weight map PNG')
  expect((await savedGround(fs))?.overrides).toBeUndefined()
  expect(live()?.groundMaterials).toEqual(groundMaterials)
  expect(await fs.readText(MAIN)).toBe(before)
})
