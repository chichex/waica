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
import type { MemFS } from '../fs/project-fs'
import { expectLayers, installGroundEditorTest, live, openGround, project, savedGround, urls } from './test-ground-editor'

// Issue #522: a refused value is written and explained, and a checked weight image is applied to the ground as it is then.

installGroundEditorTest()

const undo = '{Control>}z{/Control}'
const one = { color: 0x808080, texturePeriod: 1, rule: { heightAbove: 0 } }
const group = () => within(screen.getByRole('region', { name: 'Ground materials' }))
const layer = (index: number) => within(group().getByRole('region', { name: `Material ${index}` }))

const savedModel = async (fs: MemFS) => (await savedGround(fs))?.components?.[0]?.props
const savedMaterials = async (fs: MemFS) => (await savedModel(fs))?.groundMaterials

const RULE_PROBLEM = 'Ground on "Ground": groundMaterials.layers[0].rule must be a single heightAbove (0 to 1000000) or slopeAbove (0 to 90 degrees) threshold when no weightMap is set.'

it.each([
  { rule: { slopeAbove: 30 }, label: 'Slope threshold (degrees)', value: '91', written: { ...one, rule: { slopeAbove: 91 } }, field: 'layers.0.rule', message: RULE_PROBLEM },
  { rule: { heightAbove: 1 }, label: 'Height threshold', value: '-2', written: { ...one, rule: { heightAbove: -2 } }, field: 'layers.0.rule', message: RULE_PROBLEM },
  {
    rule: { heightAbove: 1 }, label: 'Texture period', value: '0.000000001', written: { ...one, texturePeriod: 0.000000001, rule: { heightAbove: 1 } }, field: 'layers.0.texturePeriod',
    message: 'Ground on "Ground": groundMaterials.layers[0]: texturePeriod must be positive and keep the repeated UVs representable.',
  },
])('writes a material whose $label is typed as $value, says why next to the field, and one undo takes it back', async ({ rule, label, value, written, field, message }) => {
  const original = { layers: [{ ...one, rule }] }
  const fs = await project([groundEntity('Ground', { groundMaterials: original })])
  const { user } = await openGround(fs)
  const input = layer(1).getByRole<HTMLInputElement>('spinbutton', { name: label })
  await user.click(input)
  fireEvent.input(input, { target: { value } })
  await user.keyboard('{Enter}')

  const alert = await group().findByRole('alert')
  expect(alert.closest('[data-ground-field]')?.getAttribute('data-ground-field')).toBe(field)
  expect(alert.textContent).toBe(message)
  expect(await savedMaterials(fs)).toEqual({ layers: [written] })

  await user.click(screen.getByText('Inspector', { exact: true }))
  await user.keyboard(undo)
  await expectLayers(fs, original)
  await vi.waitFor(() => expect(group().queryByRole('alert')).toBeNull())
})

/** Hold the next image read until `release`, which then answers with the image's own bytes. */
function holdNextRead() {
  const pending = heldResponse()
  const fetcher = vi.mocked(fetch)
  const read = defined(fetcher.getMockImplementation())
  let held: string | undefined
  fetcher.mockImplementation((...args) => {
    if (held !== undefined || typeof args[0] !== 'string') return read(...args)
    held = args[0]
    return pending.promise
  })
  return {
    release: () => act(async () => {
      pending.release(pngResponse(new Uint8Array(await defined(urls.get(defined(held))).arrayBuffer())))
      await pending.promise
    }),
  }
}

it('applies a checked weight image over a width confirmed meanwhile, and undoes the two apart', async () => {
  const original = { layers: [{ color: 7, rule: { slopeAbove: 33 } }] }
  const fs = await project([groundEntity('Ground', { width: 16, groundMaterials: original })])
  const { user } = await openGround(fs)
  await user.click(group().getByRole('button', { name: 'Choose weight image…' }))
  const check = holdNextRead()
  await user.click(group().getByTitle('rock.png'))
  expect(group().getByRole('status').textContent).toBe('Checking weight PNG…')
  await user.click(screen.getByRole('spinbutton', { name: 'Ground width' }))
  await user.keyboard('32{Enter}')
  await vi.waitFor(() => expect(live()?.width).toBe(32))

  await check.release()
  const painted = { weightMap: 'src/art/rock.png', layers: [{ color: 7 }] }
  await expectLayers(fs, painted)
  expect((await savedModel(fs))?.width).toBe(32)

  await user.click(screen.getByText('Inspector', { exact: true }))
  await user.keyboard(undo)
  await expectLayers(fs, original)
  expect((await savedModel(fs))?.width).toBe(32)
})

it('drops a weight image checked for other materials, and says so', async () => {
  const original = { layers: [{ color: 7, rule: { slopeAbove: 33 } }] }
  const fs = await project([groundEntity('Ground', { groundMaterials: original })])
  const { user } = await openGround(fs)
  await user.click(group().getByRole('button', { name: 'Choose weight image…' }))
  const check = holdNextRead()
  await user.click(group().getByTitle('rock.png'))
  await user.click(group().getByRole('button', { name: 'Add material' }))
  await vi.waitFor(() => expect(live()?.groundMaterials).toMatchObject({ layers: [{}, {}] }))

  await check.release()
  expect((await group().findByRole('alert')).textContent).toBe('The materials changed while the image was checked: choose it again.')
  expect(group().queryByRole('status')).toBeNull()
  expect(live()?.groundMaterials).not.toHaveProperty('weightMap')
  expect(await savedMaterials(fs)).not.toHaveProperty('weightMap')
})

