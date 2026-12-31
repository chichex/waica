// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { SceneComponentJson, SceneEntityJson } from '@waica/engine'
import rig from '../../../engine/fixtures/rig.glb?inline'
import unitBox from '../../../engine/fixtures/unit-box.glb?inline'
import { MemFS } from '../fs/project-fs'
import { GlbClipCache } from './glb-clips'
import { renderInspector, renderInspectorWithClips } from './inspector-test-support'
import { DEFAULT_COPIES_BRUSH, type CopiesBrush } from './model-copies-brush'

// The card of the copies of a Model (issue #489).

afterEach(cleanup)

const THREE_COPIES = '0 0 0 0 0 0 1 1 1;1 0 0 0 0 0 1 1 1;2 0 0 0 0 0 1 1 1'

const meadow = (model: Record<string, unknown> = {}, ...others: SceneComponentJson[]): SceneEntityJson => ({
  name: 'Meadow',
  components: [{ type: 'Model', props: { shape: 'box', ...model } }, ...others],
})

const inScene = (entity: SceneEntityJson, space?: '3d') => ({ kind: 'entity' as const, sceneName: 'main', entity, ...(space && { space }) })

const card = (): HTMLElement => screen.getByRole('group', { name: 'Copies' })
const button = (name: string): HTMLElement => within(card()).getByRole('button', { name })
const brushButtons = (): HTMLElement[] => within(card()).queryAllByRole('button', { name: /^(Paint|Erase) copies$/ })
const removeAll = (): HTMLElement | null => within(card()).queryByRole('button', { name: 'Remove all copies' })

describe('the copies card of a Model (issue #489)', () => {
  it.each([
    ['', 'no copies: it draws one model'],
    ['0 0 0 0 0 0 1 1 1', '1 copy'],
    [THREE_COPIES, '3 copies'],
  ])('says how many copies %j are', (copies, text) => {
    renderInspector(inScene(meadow({ copies }), '3d'))
    expect(within(card()).getByText(text)).toBeDefined()
  })

  it('removes them all, and offers it only when there are some', () => {
    const props = renderInspector(inScene(meadow({ copies: THREE_COPIES }), '3d'))
    fireEvent.click(button('Remove all copies'))
    expect(props.onProp).toHaveBeenLastCalledWith('Meadow', 'Model', 'copies', '')
    cleanup()

    renderInspector(inScene(meadow(), '3d'))
    expect(removeAll()).toBeNull()
  })

  it('is not there in a 2D scene, which draws no Model, nor without one', () => {
    renderInspector(inScene(meadow({ copies: THREE_COPIES })))
    expect(screen.queryByRole('group', { name: 'Copies' })).toBeNull()
    cleanup()

    renderInspector(inScene({ name: 'Bare' }, '3d'))
    expect(screen.queryByRole('group', { name: 'Copies' })).toBeNull()
  })
})

describe('the brush of the copies card (issue #489)', () => {
  const armed: CopiesBrush = { ...DEFAULT_COPIES_BRUSH, entity: 'Meadow', mode: 'paint', radius: 3 }

  it('is armed on the Model with either button, and put away with the same one', () => {
    const fresh = renderInspector(inScene(meadow(), '3d'))
    fireEvent.click(button('Paint copies'))
    expect(fresh.onCopiesBrush).toHaveBeenLastCalledWith({ ...DEFAULT_COPIES_BRUSH, entity: 'Meadow', mode: 'paint' })
    cleanup()

    const painting = renderInspector(inScene(meadow(), '3d'), { copiesBrush: armed })
    expect(brushButtons().map((each) => each.getAttribute('aria-pressed'))).toEqual(['true', 'false'])
    fireEvent.click(button('Erase copies'))
    expect(painting.onCopiesBrush).toHaveBeenLastCalledWith({ ...armed, mode: 'erase' })
    fireEvent.click(button('Paint copies'))
    expect(painting.onCopiesBrush).toHaveBeenLastCalledWith({ ...armed, mode: 'off' })
  })

  it('shows as put away on a Model that is not the one it is armed on', () => {
    renderInspector(inScene(meadow(), '3d'), { copiesBrush: { ...armed, entity: 'Forest' } })
    expect(brushButtons().map((each) => each.getAttribute('aria-pressed'))).toEqual(['false', 'false'])
  })

  it.each([
    ['brush radius (m)', '4.5', { radius: 4.5 }],
    ['copies per m²', '1000', { density: 100 }],
    ['turn ± (°)', '45', { turn: 45 }],
    ['size ± (%)', '-3', { scale: 0 }],
  ])('changes its %s to %s, held to what it can be', (label, value, change) => {
    const { onCopiesBrush } = renderInspector(inScene(meadow(), '3d'), { copiesBrush: armed })
    const field = within(card()).getByRole('spinbutton', { name: label })
    fireEvent.change(field, { target: { value } })
    expect(onCopiesBrush).toHaveBeenLastCalledWith({ ...armed, ...change })
  })

  it('keeps an option whose field is emptied, to type another', () => {
    const { onCopiesBrush } = renderInspector(inScene(meadow(), '3d'), { copiesBrush: armed })
    fireEvent.change(within(card()).getByRole('spinbutton', { name: 'copies per m²' }), { target: { value: '' } })
    expect(onCopiesBrush).not.toHaveBeenCalled()
  })
})

/** A file's bytes, from the data URI Vite inlines it as. */
const bytesOf = (dataUri: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(dataUri.slice(dataUri.indexOf(',') + 1)), (char) => char.charCodeAt(0))

/** A project with a rigged and a plain glb, and the same two as gltf. */
async function projectFiles(): Promise<MemFS> {
  const fs = new MemFS('copies', {
    'src/art/rig.gltf': JSON.stringify({ asset: { version: '2.0' }, skins: [{ joints: [0] }] }),
    'src/art/box.gltf': JSON.stringify({ asset: { version: '2.0' }, skins: [] }),
  })
  await fs.writeFile('src/art/rig.glb', bytesOf(rig))
  await fs.writeFile('src/art/box.glb', bytesOf(unitBox))
  return fs
}

describe('a Model that takes no brush (issue #489)', () => {
  it.each<[string, SceneEntityJson, RegExp]>([
    ['an Animator beside it', meadow({}, { type: 'Animator' }), /no brush: this entity has an Animator, and copies are not animated/],
    ['copies that cannot be read', meadow({ copies: '1 2 3' }), /no brush: its copies cannot be read: copy 1 of 1 has 3 numbers instead of 9/],
  ])('says so: %s', (_why, entity, reason) => {
    renderInspector(inScene(entity, '3d'))
    expect(within(card()).getByText(reason)).toBeDefined()
    expect(brushButtons()).toEqual([])
    expect(within(card()).queryAllByRole('spinbutton')).toEqual([])
  })

  it('gives no number for copies that cannot be read, which can still be removed', () => {
    renderInspector(inScene(meadow({ copies: `${THREE_COPIES};1 2 3` }), '3d'))
    expect(within(card()).getByText('an unknown number of copies')).toBeDefined()
    expect(within(card()).queryByText(/^\d+ cop/)).toBeNull()
    expect(removeAll()).not.toBeNull()
  })

  it.each(['glb', 'gltf'])('says so for a %s with a skeleton, whose copies can still be removed', async (kind) => {
    const entity = meadow({ src: `src/art/rig.${kind}`, copies: THREE_COPIES })
    const { props } = renderInspectorWithClips(inScene(entity, '3d'), new GlbClipCache(await projectFiles()))
    expect(await within(card()).findByText('no brush: this model has a skeleton, and copies are not animated')).toBeDefined()
    expect(brushButtons()).toEqual([])
    fireEvent.click(button('Remove all copies'))
    expect(props.onProp).toHaveBeenLastCalledWith('Meadow', 'Model', 'copies', '')
  })

  it.each(['glb', 'gltf'])('is not one with a %s without a skeleton', async (kind) => {
    const cache = new GlbClipCache(await projectFiles())
    const read = new Promise<void>((resolve) => cache.subscribe(resolve))
    renderInspectorWithClips(inScene(meadow({ src: `src/art/box.${kind}` }), '3d'), cache)
    await act(() => read)
    expect(brushButtons()).toHaveLength(2)
  })
})
