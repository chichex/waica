// @vitest-environment happy-dom
import { act, cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { PrefabJson } from '@waica/engine'
import knight from '../../../archetype-third-person/assets/knight.glb?inline'
import { MemFS } from '../fs/project-fs'
import { GlbClipCache, observeWrites } from './glb-clips'
import { renderInspectorWithClips } from './inspector-test-support'

const MODEL = 'src/art/hero.gltf'
const OTHER_MODEL = 'src/art/other.gltf'
const hero = (src: string, rootBone: unknown = '') => ({
  name: 'Hero', components: [{ type: 'Model', props: { src } }, { type: 'Animator', props: { rootBone } }],
})
const selectionOf = (entity: ReturnType<typeof hero>) => ({ kind: 'entity', entity, sceneName: 'main', space: '3d' }) as const
const rootBoneSelect = (): HTMLElement => screen.getByRole('combobox', { name: 'Root motion bone' })
const options = (): (string | null)[] => within(rootBoneSelect()).getAllByRole('option').map((option) => option.textContent)

function jointsGltf(name: string): string {
  return JSON.stringify({
    asset: { version: '2.0' },
    scenes: [{ nodes: [0, 1] }, { nodes: [2] }],
    nodes: [{ name: 'Auxiliary' }, { name }, { name: 'Other scene' }],
    skins: [{ joints: [1, 2] }],
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('re-reads a glTF after a write and keeps the unavailable selection without editing it', async () => {
  const fs = new MemFS('bones', { [MODEL]: jointsGltf('Hip.01') })
  const cache = new GlbClipCache(fs)
  const writes = observeWrites(fs, (path) => cache.invalidate(path))
  const { props } = renderInspectorWithClips(selectionOf(hero(MODEL, 'Hip.01')), cache)
  await vi.waitFor(() => expect(options()).toEqual(['Automatic', 'Hip.01']))

  await act(async () => writes.writeText(MODEL, jointsGltf('Hip.02')))

  await vi.waitFor(() => expect(options()).toEqual(['Automatic', 'Hip.01 — unavailable', 'Hip.02']))
  expect(within(rootBoneSelect()).getByRole('option', { selected: true }).textContent).toBe('Hip.01 — unavailable')
  expect(props.onProp).not.toHaveBeenCalled()
})

it('follows a Model.src override and can override an inherited rootBone back to Automatic', async () => {
  const fs = new MemFS('bones', { [MODEL]: jointsGltf('Hip.01'), [OTHER_MODEL]: jointsGltf('Hip01') })
  const prefab: PrefabJson = { waicaPrefab: 1, type: 'object', components: hero(MODEL, 'Hip.01').components }
  const selection = { kind: 'entity', entity: { name: 'Hero', prefab: 'objects/hero' }, sceneName: 'main', space: '3d' } as const
  const { props, rerender } = renderInspectorWithClips(selection, new GlbClipCache(fs), { prefabs: { 'objects/hero': prefab } })
  await vi.waitFor(() => expect(options()).toEqual(['Automatic', 'Hip.01']))

  rerender({ ...selection, entity: { ...selection.entity, overrides: { Model: { src: OTHER_MODEL } } } })
  await vi.waitFor(() => expect(options()).toEqual(['Automatic', 'Hip.01 — unavailable', 'Hip01']))
  expect(within(rootBoneSelect()).getByRole('option', { selected: true }).textContent).toBe('Hip.01 — unavailable')
  expect(props.onProp).not.toHaveBeenCalled()

  await userEvent.setup().selectOptions(rootBoneSelect(), '')
  expect(props.onProp.mock.calls).toEqual([['Hero', 'Animator', 'rootBone', '']])
})

it('shows non-string selections as invalid and can repair them to Automatic', async () => {
  const cache = new GlbClipCache(new MemFS('bones', { [MODEL]: jointsGltf('invalid') }))
  const { props } = renderInspectorWithClips(selectionOf(hero(MODEL, null)), cache)
  await vi.waitFor(() => expect(options()).toEqual(['Automatic', 'Invalid root motion bone', 'invalid']))
  expect(rootBoneSelect().getAttribute('aria-invalid')).toBe('true')
  expect(within(rootBoneSelect()).getByRole('option', { selected: true }).textContent).toBe('Invalid root motion bone')
  expect(props.onProp).not.toHaveBeenCalled()

  await userEvent.setup().selectOptions(rootBoneSelect(), 'Automatic')
  expect(props.onProp.mock.calls).toEqual([['Hero', 'Animator', 'rootBone', '']])
})

it('retries an unsuccessful catalogue fetch when revisiting the model', async () => {
  const fetchAsset = vi.fn(() => Promise.resolve(new Response(jointsGltf('Hip.01'))))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  vi.stubGlobal('fetch', fetchAsset)
  const cache = new GlbClipCache(new MemFS('bones', {}))
  const src = 'waica:tp-knight'
  const urlFor = vi.fn((uri: string) => `https://example.test/${uri}.gltf`)
  const { rerender } = renderInspectorWithClips(selectionOf(hero(src, 'Hip.01')), cache, { urlFor, archetype: 'third-person' })
  await vi.waitFor(() => expect(cache.revision).toBe(1))
  expect(options()).toEqual(['Automatic', 'Hip.01 — unavailable'])
  expect(fetchAsset).toHaveBeenCalledTimes(1)

  rerender(selectionOf(hero('/other.glb')))
  rerender(selectionOf(hero(src, 'Hip.01')))

  await vi.waitFor(() => expect(options()).toEqual(['Automatic', 'Hip.01']))
  expect(fetchAsset).toHaveBeenCalledTimes(2)
})

it('fetches only declared waica: models through the asset resolver', async () => {
  const bytes = Uint8Array.from(atob(knight.slice(knight.indexOf(',') + 1)), (char) => char.charCodeAt(0))
  const fetchAsset = vi.fn(() => Promise.resolve(new Response(bytes)))
  vi.stubGlobal('fetch', fetchAsset)
  const urlFor = vi.fn((uri: string) => `https://example.test/${uri}.glb`)
  const { rerender } = renderInspectorWithClips(selectionOf(hero('waica:tp-knight')), new GlbClipCache(new MemFS('bones', {})), { urlFor, archetype: 'third-person' })
  await vi.waitFor(() => expect(options()).toContain('root'))
  expect(fetchAsset).toHaveBeenCalledWith('https://example.test/waica:tp-knight.glb', { signal: expect.any(AbortSignal) as unknown })

  for (const src of ['waica:not-in-catalogue', '/art/outside.glb', 'https://example.test/outside.glb']) {
    rerender(selectionOf(hero(src, 'root')))
    expect(options()).toEqual(['Automatic', 'root — unavailable'])
  }
  expect(fetchAsset).toHaveBeenCalledTimes(1)
})
