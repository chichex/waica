// @vitest-environment happy-dom
import { act, fireEvent, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock(
  new URL('../../../../packages/engine/node_modules/three/build/three.webgpu.js', import.meta.url).pathname,
  async (importOriginal) => (await import('../../../engine/src/test-renderer.js')).withFakeRenderer(await importOriginal<Record<string, unknown>>()),
)
vi.mock('@monaco-editor/react', async () => (await import('./test-editor-stubs')).monacoStubModule())
vi.mock('./play-runner', async () => (await import('./test-editor-stubs')).playRunnerStubModule())

import { groundEntity, heldResponse, pngResponse } from '../../../engine/src/assets/test-heightmap'
import { defined } from '../../../engine/src/test-support'
import { MAIN, openEditor } from './test-editor-harness'
import { expectLayers, installGroundEditorTest, live, loadTexture, mainSceneButton, openGround, PREFAB, project, savedGround, treeGround, urls } from './test-ground-editor'

installGroundEditorTest()

const undo = '{Control>}z{/Control}'
const one = { color: 0x808080, texturePeriod: 1, rule: { heightAbove: 0 } }
const group = () => within(screen.getByRole('region', { name: 'Ground materials' }))
const layer = (index: number) => within(group().getByRole('region', { name: `Material ${index}` }))

it.each([['hill.png', 'src/art/hill.png'], ['served.png', '/served.png']])('adds %s from the project to the open viewport, selected and undoable', async (name, heightmap) => {
  const fs = await project([])
  const { user } = openEditor(fs)
  fireEvent.contextMenu(await vi.waitFor(mainSceneButton))
  await user.click(screen.getByText('New ground…'))
  const dialog = within(screen.getByRole('dialog', { name: 'New ground' }))
  expect(dialog.queryByText('Import image…')).toBeNull()
  expect(dialog.queryByTitle('nested/hidden.png')).toBeNull()
  expect(dialog.queryByTitle('not-png.jpg')).toBeNull()
  expect(dialog.queryByTitle('hill#1.png')).toBeNull()
  await user.click(await dialog.findByTitle(name))
  const create = dialog.getByRole<HTMLButtonElement>('button', { name: 'Create ground' })
  await vi.waitFor(() => expect(create.disabled).toBe(false))
  await user.click(create)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'name' }).value).toBe('Ground')
  expect(await savedGround(fs)).toEqual({ name: 'Ground', position: [0, 0, 0], components: [{ type: 'Model', props: { heightmap, width: 16, length: 16, maxHeight: 2 } }] })
  await vi.waitFor(() => expect(live()?.root?.children).toHaveLength(1))
  await user.keyboard(undo)
  expect(await savedGround(fs)).toBeUndefined()
  expect(screen.queryByRole('button', { name: /Ground$/ })).toBeNull()
})

it('does not offer broken height PNGs, and cancel does not add an entity', async () => {
  const fs = await project([])
  const { user } = openEditor(fs)
  fireEvent.contextMenu(await vi.waitFor(mainSceneButton))
  await user.click(screen.getByText('New ground…'))
  const dialog = within(screen.getByRole('dialog', { name: 'New ground' }))
  await dialog.findByTitle('hill.png')
  expect(dialog.queryByTitle('wrong.png')).toBeNull()
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Create ground' }).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(await savedGround(fs)).toBeUndefined()
})

it('leaves the 2D entity and scene menus alone', async () => {
  const { user } = await openGround(await project([groundEntity()], { space: '2d' }))
  expect(screen.queryByRole('region', { name: 'Ground materials' })).toBeNull()
  fireEvent.contextMenu(mainSceneButton())
  expect(screen.queryByText('New ground…')).toBeNull()
  await user.keyboard('{Escape}')
})

it.each(['one', 'all'])('keeps Apply %s available for overrides in a 2D scene', async (mode) => {
  const ground = { name: 'Ground', prefab: 'objects/hill', overrides: { Model: { color: 17 } } }
  const fs = await project([ground], { space: '2d', prefab: { color: 7 } })
  const { user } = await openGround(fs)
  expect(screen.queryByRole('region', { name: 'Ground materials' })).toBeNull()
  const apply = mode === 'one' ? screen.getByTitle(/Apply to the prefab/) : screen.getByRole('button', { name: /Apply all/ })
  await user.click(apply)
  expect((await savedGround(fs))?.overrides).toBeUndefined()
  expect(await fs.readText(PREFAB)).toContain('"color": 17')
})

it('adds, moves, edits and removes layers as separate edits in the open view', async () => {
  const fs = await project([groundEntity()])
  const { user } = await openGround(fs)
  const add = () => user.click(group().getByRole('button', { name: 'Add material' }))
  await add()
  await expectLayers(fs, { layers: [one] })
  await add()
  const color = defined(layer(2).getByText('Color').parentElement?.querySelector('input'))
  fireEvent.input(color, { target: { value: '#aabbaa' } })
  fireEvent.input(color, { target: { value: '#bbccaa' } })
  await expectLayers(fs, { layers: [one, one] })
  fireEvent.change(color, { target: { value: '#bbaacc' } })
  const colored = { ...one, color: '#bbaacc' }
  await expectLayers(fs, { layers: [one, colored] })
  await user.click(layer(2).getByRole('button', { name: 'Move up' }))
  await expectLayers(fs, { layers: [colored, one] })
  await user.keyboard(undo)
  await expectLayers(fs, { layers: [one, colored] })
  await user.keyboard(undo)
  await expectLayers(fs, { layers: [one, one] })
  await user.keyboard(undo)
  await expectLayers(fs, { layers: [one] })
  await user.click(layer(1).getByRole('button', { name: 'Remove material' }))
  await expectLayers(fs, undefined)
  await user.keyboard(undo)
  await expectLayers(fs, { layers: [one] })
})

it('moves the open texture picker with its layer', async () => {
  const other = { ...one, color: 5, rule: { slopeAbove: 7 } }
  const fs = await project([groundEntity('Ground', { groundMaterials: { layers: [one, other] } })])
  const { user } = await openGround(fs)
  await user.click(layer(2).getByRole('button', { name: 'Choose texture…' }))
  await user.type(layer(2).getByRole('searchbox'), 'rock')
  await user.click(layer(2).getByRole('button', { name: 'Move up' }))
  expect(layer(2).queryByRole('searchbox')).toBeNull()
  expect(layer(1).getByRole<HTMLInputElement>('searchbox').value).toBe('rock')
  await user.click(await layer(1).findByTitle('rock.png'))
  await expectLayers(fs, { layers: [{ texture: 'src/art/rock.png', texturePeriod: 1, rule: other.rule }, one] })
  await user.keyboard(undo)
  await expectLayers(fs, { layers: [other, one] })
})

it('changes layer texture, period and rule without normalizing their siblings', async () => {
  const fs = await project([groundEntity('Ground', { groundMaterials: { layers: [one] } })])
  const { user } = await openGround(fs)
  await user.click(layer(1).getByRole('button', { name: 'Choose texture…' }))
  await user.click(await layer(1).findByTitle('served-rock.png'))
  const textured = { texture: '/served-rock.png', texturePeriod: 1, rule: one.rule }
  await expectLayers(fs, { layers: [textured] })
  const period = layer(1).getByRole('spinbutton', { name: 'Texture period' })
  fireEvent.change(period, { target: { value: '2.5' } })
  fireEvent.blur(period)
  const repeated = { ...textured, texturePeriod: 2.5 }
  await expectLayers(fs, { layers: [repeated] })
  await user.selectOptions(layer(1).getByRole('combobox', { name: 'Rule' }), 'slopeAbove')
  const sloped = { ...repeated, rule: { slopeAbove: 0 } }
  await expectLayers(fs, { layers: [sloped] })
  const threshold = layer(1).getByRole('spinbutton', { name: 'Slope threshold (degrees)' })
  fireEvent.change(threshold, { target: { value: '29' } })
  fireEvent.blur(threshold)
  const steeper = { ...sloped, rule: { slopeAbove: 29 } }
  await expectLayers(fs, { layers: [steeper] })
  await user.click(layer(1).getByRole('button', { name: 'Use color' }))
  await expectLayers(fs, { layers: [{ color: '#808080', texturePeriod: 2.5, rule: steeper.rule }] })
  for (const previous of [steeper, sloped, repeated, textured, one]) {
    await user.keyboard(undo)
    await expectLayers(fs, { layers: [previous] })
  }
})

it('loads a percent-encoded served texture from the local project in the viewport', async () => {
  const fs = await project([groundEntity('Ground', { groundMaterials: { layers: [one] } })])
  const { user } = await openGround(fs)
  await user.click(layer(1).getByRole('button', { name: 'Choose texture…' }))
  const image = await layer(1).findByTitle('hill#1.png')
  const url = image.querySelector('img')?.getAttribute('src')
  expect(url).toMatch(/^blob:ground-test-/)
  await user.click(image)
  await expectLayers(fs, { layers: [{ texture: '/hill%231.png', texturePeriod: 1, rule: one.rule }] })
  expect(loadTexture).toHaveBeenCalledWith(url, expect.any(Function), undefined, expect.any(Function))
})

it('replaces rules and weight images in both directions, but cancelling does nothing', async () => {
  const original = { layers: [{ color: 7, rule: { slopeAbove: 33 } }] }
  const fs = await project([groundEntity('Ground', { groundMaterials: original })])
  const { user } = await openGround(fs)
  const choose = () => user.click(group().getByRole('button', { name: 'Choose weight image…' }))
  await choose()
  await user.click(group().getByRole('button', { name: 'Cancel' }))
  await expectLayers(fs, original)
  await choose()
  await user.click(group().getByTitle('rock.png'))
  const painted = { weightMap: 'src/art/rock.png', layers: [{ color: 7 }] }
  await expectLayers(fs, painted)
  await user.click(group().getByRole('button', { name: 'Use rules' }))
  await expectLayers(fs, { layers: [{ color: 7, rule: { heightAbove: 0 } }] })
  await user.keyboard(undo)
  await expectLayers(fs, painted)
  await user.keyboard(undo)
  await expectLayers(fs, original)
})

it('keeps handwritten materials byte for byte on open and save', async () => {
  const groundMaterials = { layers: [{ texture: 'src/art/rock.png', rule: { heightAbove: 1 } }, { color: '#497039', texturePeriod: 1, rule: { slopeAbove: 24 } }] }
  const fs = await project([groundEntity('Ground', { groundMaterials })])
  const before = await fs.readText(MAIN)
  await openGround(fs)
  expect(layer(1).getByText('src/art/rock.png')).toBeDefined()
  expect(layer(1).getByPlaceholderText<HTMLInputElement>('Default: 1').value).toBe('')
  expect(layer(2).getByRole<HTMLInputElement>('spinbutton', { name: 'Texture period' }).value).toBe('1')
  expect(layer(2).getByRole<HTMLInputElement>('spinbutton', { name: 'Slope threshold (degrees)' }).value).toBe('24')
  await expectLayers(fs, groundMaterials)
  expect(await fs.readText(MAIN)).toBe(before)
})

it.each([
  [{ weightMap: '/wrong.png', layers: [one, one, one, one] }, 'layers', 'Ground on "Ground": groundMaterials.layers must contain one to three additional layers.'],
  [{ weightMap: '/wrong.png', layers: [one] }, 'weightMap', 'Ground on "Ground": groundMaterials has both a weightMap and rules; use only one source.'],
  [{ weightMap: 'https://example.test/weights.png', layers: [{ color: 7 }] }, 'weightMap', 'Ground on "Ground": groundMaterials.weightMap must be a project PNG reference.'],
  [{ weightMap: '/wrong.png', layers: [{ color: 7 }] }, 'weightMap', 'Ground on "Ground": "/wrong.png": expected a PNG image'],
  [{ weightMap: '/wrong.png', layers: [{ texture: '/missing.svg' }] }, 'layers.0.texture', 'Ground on "Ground" param "Model.groundMaterials.layers[0].texture" references missing texture "/missing.svg".'],
  [{ weightMap: '/wrong.png', layers: [{ texture: '/served.png' }] }, 'layers.0.texture', 'Ground on "Ground" param "Model.groundMaterials.layers[0].texture" is "/served.png", a PNG of 16 bits per channel, which a browser may draw black or white on WebGPU: save it with 8.'],
  [{ weightMap: '/wrong.png', layers: [{ texture: 'src/art/hill.png' }] }, 'layers.0.texture', 'Ground on "Ground" param "Model.groundMaterials.layers[0].texture" is "src/art/hill.png", a PNG of 16 bits per channel, which a browser may draw black or white on WebGPU: save it with 8.'],
  [{ weightMap: '/missing.png', layers: [{ color: 7 }] }, 'weightMap', 'Ground on "Ground": "/missing.png": missing or not a regular file inside the project'],
  [{ weightMap: 'src/art/nested/hidden.png', layers: [{ color: 7 }] }, 'weightMap', 'Ground on "Ground": "src/art/nested/hidden.png": not bundled by the project. The file exists, but src/main.ts globs \'./art/*\', which skips subfolders: change that glob to \'./art/**/*\'.'],
])('reports only the first validator problem for %j next to %s', async (groundMaterials, field, message) => {
  const changed = groundEntity('Ground', { groundMaterials })
  await openGround(await project([changed]))
  const alert = await group().findByRole('alert')
  expect(alert.closest('[data-ground-field]')?.getAttribute('data-ground-field')).toBe(field)
  expect(alert.textContent).toBe(message)
})

it('ignores a rejected PNG check from an earlier image selection', async () => {
  const fs = await project([groundEntity('Ground', { groundMaterials: { weightMap: '/wrong.png', layers: [{ color: 7 }] } })])
  const pending = heldResponse()
  const fetcher = vi.mocked(fetch)
  const read = defined(fetcher.getMockImplementation())
  fetcher.mockImplementation((...args) => typeof args[0] === 'string' && urls.get(args[0])?.size === 32 ? pending.promise : read(...args))
  const { user } = await openGround(fs)
  await vi.waitFor(() => expect(fetcher.mock.calls.some(([url]) => typeof url === 'string' && urls.get(url)?.size === 32)).toBe(true))
  await user.click(group().getByRole('button', { name: 'Choose weight image…' }))
  await user.click(group().getByTitle('rock.png'))
  await act(async () => {
    pending.release(pngResponse(new Uint8Array(32)))
    await pending.promise
  })
  expect(group().queryByRole('alert')).toBeNull()
})

it('keeps prefab material overrides out of the definition and masks inherited layers after reopening', async () => {
  const fs = await project([{ name: 'Ground', prefab: 'objects/hill' }], { prefab: { groundMaterials: { layers: [one] }, color: 7 } })
  const prefab = await fs.readText(PREFAB)
  const editor = await openGround(fs)
  await editor.user.click(layer(1).getByRole('button', { name: 'Remove material' }))
  expect((await savedGround(fs))?.overrides).toEqual({ Model: { groundMaterials: { layers: [] } } })
  expect(screen.queryByRole('button', { name: /Apply (all|other overrides)/ })).toBeNull()
  expect(await fs.readText(PREFAB)).toBe(prefab)
  editor.unmount()
  await openGround(fs)
  expect(group().queryByRole('region', { name: 'Material 1' })).toBeNull()
  await vi.waitFor(() => {
    expect(live()?.root?.children).toHaveLength(1)
    expect(live()?.groundMaterials).toBeUndefined()
  })
})

it('applies other overrides without applying the terrain material group', async () => {
  const groundMaterials = { layers: [{ ...one, color: 9 }] }
  const fs = await project([{ name: 'Ground', prefab: 'objects/hill', overrides: { Model: { width: 12, groundMaterials } } }], { prefab: { groundMaterials: { layers: [one] } } })
  const { user } = await openGround(fs)
  await user.click(screen.getByRole('button', { name: /Apply other overrides/ }))
  expect((await savedGround(fs))?.overrides).toEqual({ Model: { groundMaterials } })
  expect(await fs.readText(PREFAB)).toContain('"width": 12')
  expect(await fs.readText(PREFAB)).toContain(`"color": ${one.color}`)
})

it('keeps 3D prefab child materials in the instance when applying other overrides', async () => {
  const original = { layers: [one] }
  const groundMaterials = { layers: [{ ...one, color: 9 }] }
  const child = groundEntity('Ridge', { color: 7, groundMaterials: original })
  const ground = { name: 'Ground', prefab: 'objects/hill', childOverrides: { Ridge: { Model: { width: 12, color: 17, groundMaterials } } } }
  const fs = await project([ground], { prefab: {}, children: [child] })
  const { user } = await openGround(fs)
  await user.click(screen.getByRole('button', { name: /Apply other overrides/ }))
  expect((await savedGround(fs))?.childOverrides).toEqual({ Ridge: { Model: { color: 17, groundMaterials } } })
  expect(screen.queryByRole('button', { name: /Apply (all|other overrides)/ })).toBeNull()
  const blueprint: unknown = JSON.parse(defined(await fs.readText(PREFAB)))
  expect(blueprint).toMatchObject({ children: [{ name: 'Ridge', components: [{ props: { width: 12, color: 7, groundMaterials: original } }] }] })
})

it('commits a multi-digit base texture period as one viewport edit and one undo step', async () => {
  const fs = await project([groundEntity('Ground', { texture: 'src/art/rock.png', texturePeriod: 1 })])
  const { user } = await openGround(fs)
  const period = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Ground texture period' })
  const savedPeriod = async () => (await savedGround(fs))?.components?.[0]?.props?.texturePeriod
  await user.clear(period)
  await user.type(period, '25')
  expect(period.value).toBe('25')
  expect(await savedPeriod()).toBe(1)
  expect(live()?.texturePeriod).toBe(1)
  await user.keyboard('{Enter}')
  expect(await savedPeriod()).toBe(25)
  await vi.waitFor(() => expect(live()?.texturePeriod).toBe(25))
  await user.keyboard(undo)
  expect(await savedPeriod()).toBe(1)
  await vi.waitFor(() => expect(live()?.texturePeriod).toBe(1))
})

it.each([false, true])('swaps base material alternatives and undoes consecutive changes independently (inherited: %s)', async (inherited) => {
  const base = { color: 0x123456 }
  const fs = inherited ? await project([{ name: 'Ground', prefab: 'objects/hill' }], { prefab: base })
    : await project([groundEntity('Ground', base)])
  const { user } = await openGround(fs)
  await user.click(screen.getByRole('button', { name: 'Choose image…' }))
  await user.click(screen.getByTitle('rock.png'))
  const props = async () => {
    const item = await savedGround(fs)
    return inherited ? item?.overrides?.Model : item?.components?.[0]?.props
  }
  expect(await props()).toMatchObject({ texture: 'src/art/rock.png' })
  expect(await props()).not.toHaveProperty('color')
  await vi.waitFor(() => expect(live()?.root?.children).toHaveLength(1))
  const color = defined(document.querySelector<HTMLInputElement>('input[type="color"]'))
  fireEvent.change(color, { target: { value: '#aabbcc' } })
  fireEvent.change(color, { target: { value: '#ccaabb' } })
  expect(await props()).toMatchObject({ color: 0xccaabb })
  expect(await props()).not.toHaveProperty('texture')
  await vi.waitFor(() => expect(live()?.color).toBe(0xccaabb))
  await user.keyboard(undo)
  expect(await props()).toMatchObject({ color: 0xaabbcc })
  await vi.waitFor(() => expect(live()?.color).toBe(0xaabbcc))
  await user.keyboard(undo)
  expect(await props()).toMatchObject({ texture: 'src/art/rock.png' })
  expect(treeGround()).toBeDefined()
})
