// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUNTIME_BRIDGE_SYMBOL } from '../runtime-bridge.js'
import {
  defaultSaveBackend,
  DesktopSaveBackend,
  MemorySaveBackend,
  WebStorageSaveBackend,
  type SaveBackend,
} from './save-backend.js'

// Issue #300: where saves are kept on each host (ADR 0037).

beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(globalThis, RUNTIME_BRIDGE_SYMBOL)
  localStorage.clear()
})

/** What every backend promises: a slot holds one text, replaced whole, until it is removed. */
async function contract(backend: SaveBackend): Promise<void> {
  expect(await backend.read('auto')).toBeNull()
  await backend.write('auto', 'one')
  await backend.write('auto', 'two')
  await backend.write('slot-2', 'three')
  expect(await backend.read('auto')).toBe('two')
  expect((await backend.slots()).sort()).toEqual(['auto', 'slot-2'])
  await backend.remove('auto')
  await backend.remove('auto')
  expect(await backend.read('auto')).toBeNull()
  expect(await backend.slots()).toEqual(['slot-2'])
}

describe('MemorySaveBackend', () => {
  it('keeps the contract, and two of them share nothing', async () => {
    await contract(new MemorySaveBackend())
    const first = new MemorySaveBackend()
    await first.write('auto', 'kept')
    expect(await new MemorySaveBackend().read('auto')).toBeNull()
  })
})

describe('WebStorageSaveBackend', () => {
  it('keeps the contract in localStorage, one key per slot under its namespace', async () => {
    await contract(new WebStorageSaveBackend(localStorage, 'hero-quest'))
    expect(localStorage.getItem('waica-save:hero-quest:slot-2')).toBe('three')
  })

  it('keeps two games on one origin apart: neither reads nor lists the other’s slots', async () => {
    const hero = new WebStorageSaveBackend(localStorage, 'hero-quest')
    const other = new WebStorageSaveBackend(localStorage, 'other-game')
    localStorage.setItem('unrelated', 'x')
    await hero.write('auto', 'hero')
    expect(await other.read('auto')).toBeNull()
    expect(await other.slots()).toEqual([])
    expect(await hero.slots()).toEqual(['auto'])
  })

  it('rejects, rather than throws, when the browser refuses the write', async () => {
    const full: Storage = {
      length: 0,
      clear: () => {},
      getItem: () => null,
      key: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new DOMException('quota exceeded', 'QuotaExceededError')
      },
    }
    await expect(new WebStorageSaveBackend(full, 'full').write('auto', 'x')).rejects.toThrow('quota exceeded')
  })
})

describe('DesktopSaveBackend', () => {
  it('passes each call to the shell and keeps only the answers a save can be', async () => {
    const shell = {
      read: vi.fn(() => Promise.resolve(42 as unknown as string)),
      write: vi.fn(() => Promise.resolve()),
      remove: vi.fn(() => Promise.resolve()),
      slots: vi.fn(() => Promise.resolve(['auto', '../etc', 7, 'Slot'] as unknown as string[])),
    }
    const backend = new DesktopSaveBackend(shell)
    expect(await backend.read('auto')).toBeNull()
    await backend.write('auto', 'text')
    await backend.remove('auto')
    expect(await backend.slots()).toEqual(['auto'])
    expect(shell.write).toHaveBeenCalledWith('auto', 'text')
    expect(shell.remove).toHaveBeenCalledWith('auto')
  })
})

describe('defaultSaveBackend', () => {
  it('saves to localStorage under the namespace on the web', async () => {
    await defaultSaveBackend('web-game').write('auto', 'x')
    expect(localStorage.getItem('waica-save:web-game:auto')).toBe('x')
  })

  it('saves to the shell’s folder when the desktop bridge offers one', async () => {
    const saves = new MemorySaveBackend()
    vi.stubGlobal('waicaDesktop', { quit: vi.fn(), setFullscreen: vi.fn(), isFullscreen: vi.fn(), saves })
    await defaultSaveBackend('desktop-game').write('auto', 'x')
    expect(await saves.read('auto')).toBe('x')
    expect(localStorage.length).toBe(0)
  })

  it('falls back to localStorage under a shell older than saves', async () => {
    vi.stubGlobal('waicaDesktop', { quit: vi.fn(), setFullscreen: vi.fn(), isFullscreen: vi.fn() })
    await defaultSaveBackend('old-shell').write('auto', 'x')
    expect(localStorage.getItem('waica-save:old-shell:auto')).toBe('x')
  })

  it('never touches the browser’s storage in a Run Session: every page it loads starts with no saves', async () => {
    Reflect.set(globalThis, RUNTIME_BRIDGE_SYMBOL, { protocolVersion: 1, register: () => {}, unregister: () => {} })
    localStorage.setItem('waica-save:session:auto', 'left by an earlier run')
    const backend = defaultSaveBackend('session')
    expect(backend).toBeInstanceOf(MemorySaveBackend)
    expect(await backend.read('auto')).toBeNull()
    await backend.write('auto', 'x')
    expect(localStorage.getItem('waica-save:session:auto')).toBe('left by an earlier run')
  })

  it('keeps saves in memory, and says so, where the browser blocks storage', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(defaultSaveBackend('blocked')).toBeInstanceOf(MemorySaveBackend)
    expect(warn).toHaveBeenCalledWith('[waica] the browser offers no storage: saves last only until the page closes')
  })
})
