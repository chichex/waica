// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SteamDeclaration } from './export-command'
import { ExportModal } from './ExportModal'

afterEach(cleanup)

/** The Export modal, its target already switched to Desktop as the user would. */
async function renderModal(steam: SteamDeclaration = null) {
  const opened = renderExport(steam)
  await opened.user.click(screen.getByRole('radio', { name: /^Desktop/ }))
  return opened
}

function renderExport(steam: SteamDeclaration = null) {
  const user = userEvent.setup()
  const onClose = vi.fn<() => void>()
  render(<ExportModal steam={steam} onClose={onClose} />, { reactStrictMode: true })
  return { user, onClose, dialog: screen.getByRole('dialog', { name: 'Export' }) }
}

function command(): string {
  return screen.getByRole<HTMLInputElement>('textbox', { name: 'Run this in your project folder:' }).value
}

describe('ExportModal: one modal, the web or the desktop (issue #306, ADR 0039)', () => {
  it('opens on the web target with its one command, and no desktop options', () => {
    renderExport()
    expect(screen.getByRole('radio', { name: /^Web/ })).toHaveProperty('checked', true)
    expect(screen.getByRole('radio', { name: /^Desktop/ })).toHaveProperty('checked', false)
    expect(command()).toBe('npx @waica/cli export web .')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('says what the web export writes, and links to its upload guide', () => {
    const { dialog } = renderExport()
    expect(within(dialog).getByText(/index\.html at its root/)).toBeDefined()
    expect(within(dialog).getByRole('link', { name: /itch\.io and static hosts/ }).getAttribute('href')).toBe(
      'https://github.com/chichex/waica/blob/main/docs/web-export.md',
    )
  })

  it('switches to the desktop command and options, and back, keeping the platforms picked', async () => {
    const { user } = renderExport()
    await user.click(screen.getByRole('radio', { name: /^Desktop/ }))
    expect(command()).toBe('npx @waica/cli export desktop .')
    await user.click(screen.getByRole('checkbox', { name: 'macOS' }))
    await user.click(screen.getByRole('radio', { name: /^Web/ }))
    expect(command()).toBe('npx @waica/cli export web .')
    await user.click(screen.getByRole('radio', { name: /^Desktop/ }))
    expect(command()).toBe('npx @waica/cli export desktop . --platform linux,win32')
  })

  it('copies the web command', async () => {
    const { user } = renderExport()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    expect(writeText).toHaveBeenCalledWith('npx @waica/cli export web .')
  })
})

describe('ExportModal, desktop builds the command (issue 200 CA-24)', () => {
  it('starts with the three platforms checked and the plain command', async () => {
    await renderModal()
    for (const name of ['Linux', 'Windows', 'macOS']) expect(screen.getByRole('checkbox', { name })).toHaveProperty('checked', true)
    expect(command()).toBe('npx @waica/cli export desktop .')
  })

  it('names the platforms left when one is unchecked, live', async () => {
    const { user } = await renderModal()
    await user.click(screen.getByRole('checkbox', { name: 'macOS' }))
    expect(command()).toBe('npx @waica/cli export desktop . --platform linux,win32')
    await user.click(screen.getByRole('checkbox', { name: 'Linux' }))
    expect(command()).toBe('npx @waica/cli export desktop . --platform win32')
  })

  it('disables Copy when no platform is left', async () => {
    const { user } = await renderModal()
    for (const name of ['Linux', 'Windows', 'macOS']) await user.click(screen.getByRole('checkbox', { name }))
    expect(screen.getByRole('button', { name: 'Copy' })).toHaveProperty('disabled', true)
  })

})

describe('ExportModal, desktop: Steam and the guide (issue 200 CA-24)', () => {
  it('offers Steam only when game.json declares it, on by default, and --no-steam when turned off', async () => {
    const { user } = await renderModal({ appId: 480 })
    const steam = screen.getByRole('checkbox', { name: 'Include Steamworks (app 480)' })
    expect(steam).toHaveProperty('checked', true)
    expect(command()).toBe('npx @waica/cli export desktop .')
    await user.click(steam)
    expect(command()).toBe('npx @waica/cli export desktop . --no-steam')
  })

  it('has no Steam toggle without desktop.steam', async () => {
    await renderModal(null)
    expect(screen.queryByRole('checkbox', { name: /Steamworks/ })).toBeNull()
  })

  it('links to the signing and store guide', async () => {
    const { dialog } = await renderModal()
    expect(within(dialog).getByRole('link', { name: /Signing and store upload/ }).getAttribute('href')).toBe(
      'https://github.com/chichex/waica/blob/main/docs/desktop-export.md',
    )
  })
})

describe('ExportModal, desktop copies the command (issue 200 CA-25)', () => {
  it('says Copied once the clipboard took the command', async () => {
    const { user } = await renderModal()
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    expect(writeText).toHaveBeenCalledWith('npx @waica/cli export desktop .')
    expect(await screen.findByText('Copied')).toBeDefined()
  })

  it('tells how to copy by hand when the clipboard refuses', async () => {
    const { user } = await renderModal()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('denied', 'NotAllowedError'))
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByText("Couldn't copy: select the command and press Ctrl+C")).toBeDefined()
  })

  it('keeps the command read-only and selects all of it on focus', async () => {
    const { user } = await renderModal()
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Run this in your project folder:' })
    expect(field.readOnly).toBe(true)
    await user.click(field)
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length])
  })

  it('closes on Escape and on Close', async () => {
    const { user, onClose } = await renderModal()
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

describe('ExportModal, desktop: the copy message follows the command (issue 200 CA-25)', () => {
  it('clears Copied once the command changes', async () => {
    const { user } = await renderModal()
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByText('Copied')).toBeDefined()
    await user.click(screen.getByRole('checkbox', { name: 'macOS' }))
    expect(screen.queryByText('Copied')).toBeNull()
  })
})

describe('ExportModal, desktop: Steam without an app id (review of PR 218)', () => {
  it('still offers the toggle, says the id is missing, and --no-steam turns it off', async () => {
    const { user } = await renderModal({ appId: null })
    const steam = screen.getByRole('checkbox', { name: /Include Steamworks \(no app id in game\.json\)/ })
    expect(steam).toHaveProperty('checked', true)
    await user.click(steam)
    expect(command()).toBe('npx @waica/cli export desktop . --no-steam')
  })
})

describe('ExportModal, desktop: the focus (review of PR 218)', () => {
  it('moves into the dialog as it opens, so Tab walks its controls and not the toolbar behind it', () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    renderExport()
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: /^Web/ }))
    opener.remove()
  })
})
