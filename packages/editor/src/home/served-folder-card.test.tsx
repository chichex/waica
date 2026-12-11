// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defined } from '../../../engine/src/test-support'
import type { ProjectFS } from '../fs/project-fs'
import type { Fetcher } from '../fs/served-fs'
import { fakeServedApi } from '../fs/test-served-api'

/**
 * Home with the folder `waica <dir>` serves (issue #305, ADR 0048): which
 * ways in it offers with and without the File System Access API, and what
 * opening and creating write through the CLI's API (a fake of it here).
 */

vi.mock('../fs/recents', () => ({
  listRecents: () => Promise.resolve([]),
  saveRecent: () => Promise.resolve(),
  removeRecent: () => Promise.resolve(),
  ensurePermission: () => Promise.resolve(true),
}))

import { Home } from './Home'

const SCENE = 'src/scenes/main.scene.json'
const confirmStub = vi.fn<(message?: string) => boolean>(() => true)
const alertStub = vi.fn<(message?: string) => void>()
const pickerStub = vi.fn(() => Promise.reject(new Error('the folder picker must not open')))

function renderHome(api: ReturnType<typeof fakeServedApi>) {
  vi.stubGlobal('fetch', api.fetcher)
  const onOpen = vi.fn<(fs: ProjectFS) => void>()
  render(<Home onOpen={onOpen} served={api.project} />, { reactStrictMode: true })
  return { onOpen, user: userEvent.setup() }
}

beforeEach(() => {
  vi.stubGlobal('confirm', confirmStub)
  vi.stubGlobal('alert', alertStub)
  vi.stubGlobal('showDirectoryPicker', pickerStub)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  for (const stub of [confirmStub, alertStub, pickerStub]) stub.mockClear()
})

it('opens it in a browser without the folder API, which offers nothing else but the demo', async () => {
  vi.stubGlobal('showDirectoryPicker', undefined)
  const { onOpen, user } = renderHome(fakeServedApi({ [SCENE]: '{"waicaScene":3,"entities":[]}' }))

  const card = await screen.findByRole('button', { name: /Open “served-game”/ })
  expect(card.textContent).toContain('/home/me/served-game — served by the waica CLI')
  expect(screen.getByRole('button', { name: /Create project/ })).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: /Open project/ })).toHaveProperty('disabled', true)
  expect(screen.getByText(/only in Chrome and Edge/).textContent).toContain('It edits the folder the waica CLI serves instead')
  await user.click(card)

  await vi.waitFor(() => expect(onOpen).toHaveBeenCalledOnce())
  const fs = defined(onOpen.mock.calls[0]?.[0])
  expect(fs.kind).toBe('served')
  expect(fs.diskPath).toBe('/home/me/served-game')
  expect(confirmStub).not.toHaveBeenCalled()
})

it('offers it beside the folder cards where the folder API exists', async () => {
  renderHome(fakeServedApi({ [SCENE]: '{}' }))

  expect(await screen.findByRole('button', { name: /Open “served-game”/ })).toHaveProperty('disabled', false)
  expect(screen.getByRole('button', { name: /Create project/ })).toHaveProperty('disabled', false)
  expect(screen.queryByText(/only in Chrome and Edge/)).toBeNull()
})

it('creates a project straight into an empty one, art bytes included, and opens it', async () => {
  vi.stubGlobal('showDirectoryPicker', undefined)
  const api = fakeServedApi({}, { name: 'new-game', path: '/home/me/new-game' })
  const { onOpen, user } = renderHome(api)

  await user.click(await screen.findByRole('button', { name: /Create a project in “new-game”/ }))
  await user.click(screen.getByRole('button', { name: /Platformer/ }))
  expect(screen.getByRole('textbox')).toHaveProperty('value', 'new-game')
  await user.click(screen.getByRole('button', { name: 'Create in new-game' }))

  await vi.waitFor(() => expect(onOpen).toHaveBeenCalledOnce())
  expect(defined(onOpen.mock.calls[0]?.[0]).kind).toBe('served')
  expect(JSON.parse(defined(api.text('package.json')))).toMatchObject({ name: 'new-game' })
  expect(JSON.parse(defined(api.text('src/game.json')))).toMatchObject({ archetype: 'platformer' })
  expect(api.text(SCENE)).toBeDefined()
  const art = [...api.files.keys()].filter((path) => path.startsWith('src/art/') && path.endsWith('.png'))
  expect(art.length).toBeGreaterThan(0)
  expect([...defined(api.files.get(defined(art[0])))]).toEqual([1, 2, 3, 4])
})

it('never creates over files that landed in it after Home looked', async () => {
  const api = fakeServedApi({}, { name: 'new-game', path: '/home/me/new-game' })
  const { onOpen, user } = renderHome(api)

  await user.click(await screen.findByRole('button', { name: /Create a project in “new-game”/ }))
  await user.click(screen.getByRole('button', { name: /Platformer/ }))
  api.files.set('README.md', new TextEncoder().encode('mine'))
  await user.click(screen.getByRole('button', { name: 'Create in new-game' }))

  await vi.waitFor(() => expect(alertStub).toHaveBeenCalledWith('"new-game" is no longer empty — open it instead, or start the CLI on an empty folder.'))
  expect(onOpen).not.toHaveBeenCalled()
  expect([...api.files.keys()]).toEqual(['README.md'])
})

it('offers an empty scene for a served folder that has files but no scene', async () => {
  const api = fakeServedApi({ 'README.md': '# notes' })
  const { onOpen, user } = renderHome(api)

  await user.click(await screen.findByRole('button', { name: /Open “served-game”/ }))

  await vi.waitFor(() => expect(onOpen).toHaveBeenCalledOnce())
  expect(confirmStub).toHaveBeenCalledOnce()
  expect(api.text(SCENE)).toBeDefined()
})

it('tells why when the CLI stopped serving it', async () => {
  const { onOpen, user } = renderHome(fakeServedApi({ [SCENE]: '{}' }))
  const card = await screen.findByRole('button', { name: /Open “served-game”/ })
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')))
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})

  await user.click(card)

  await vi.waitFor(() => expect(alertStub).toHaveBeenCalledOnce())
  quiet.mockRestore()
  expect(alertStub).toHaveBeenCalledWith(expect.stringMatching(/^The waica CLI could not do that: Failed to fetch/))
  expect(onOpen).not.toHaveBeenCalled()
})

it('still opens it when the CLI cannot list it, and says why (review of PR #326)', async () => {
  const api = fakeServedApi({ [SCENE]: '{}' })
  const failingTree: Fetcher = (input, init) =>
    input.endsWith('/tree')
      ? Promise.resolve(new Response('{"error":"permission denied (EACCES)"}', { status: 500, headers: { 'content-type': 'application/json' } }))
      : api.fetcher(input, init)
  const { onOpen, user } = renderHome({ ...api, fetcher: failingTree })

  expect(await screen.findByText(/Could not list it: list the project: permission denied \(EACCES\)/)).toBeDefined()
  const card = screen.getByRole('button', { name: /Open “served-game”/ })
  expect(card).toHaveProperty('disabled', false)
  await user.click(card)

  await vi.waitFor(() => expect(onOpen).toHaveBeenCalledOnce())
})

it('names the package after a folder whose own name is not a package name (review of PR #326)', async () => {
  const api = fakeServedApi({}, { name: 'Space Cats!', path: '/home/me/Space Cats!' })
  const { onOpen, user } = renderHome(api)

  await user.click(await screen.findByRole('button', { name: /Create a project in “Space Cats!”/ }))
  await user.click(screen.getByRole('button', { name: /Platformer/ }))
  const name = screen.getByRole('textbox')
  expect(name).toHaveProperty('value', 'space-cats')
  await user.clear(name)
  await user.type(name, 'Bad Name')
  expect(screen.getByText(/it becomes the package name/).textContent).not.toContain('folder')
  await user.clear(name)
  await user.type(name, 'space-cats')
  await user.click(screen.getByRole('button', { name: 'Create in Space Cats!' }))

  await vi.waitFor(() => expect(onOpen).toHaveBeenCalledOnce())
  expect(JSON.parse(defined(api.text('package.json')))).toMatchObject({ name: 'space-cats' })
})
