// Issue #300: the desktop shell keeps the game's saves as files in the app's
// user-data folder (ADR 0037), reached from the page only through the preload.
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isSaveSlot } from '../../../../engine/src/saves/save-file.js'
import { createDesktopApi } from './desktop-bridge.js'
import { MAX_SAVE_BYTES, saveFolder } from './save-folder.js'
import { cleanupShellDirs, listener, rendererIpc, started } from './test-shell.js'

afterEach(cleanupShellDirs)

describe('the save folder', () => {
  it('keeps one <slot>.json per slot, created on the first write, and lists and removes them', async () => {
    const { dir } = await started()
    const folder = saveFolder(path.join(dir, 'saves'))
    expect(await folder.slots()).toEqual([])
    expect(await folder.read('auto')).toBeNull()

    await folder.write('auto', '{"first":1}')
    await folder.write('auto', '{"second":2}')
    await folder.write('slot-2', '{}')

    expect(await readFile(path.join(folder.dir, 'auto.json'), 'utf8')).toBe('{"second":2}')
    expect(await folder.read('auto')).toBe('{"second":2}')
    expect((await folder.slots()).sort()).toEqual(['auto', 'slot-2'])
    // Every write renamed its temporary file over the slot's: none is left behind.
    expect((await readdir(folder.dir)).sort()).toEqual(['auto.json', 'slot-2.json'])

    await folder.remove('auto')
    await folder.remove('auto')
    expect(await folder.slots()).toEqual(['slot-2'])
  })

})

describe('what the save folder refuses', () => {
  it('refuses a slot that is not one, so no page can reach a file outside the folder', async () => {
    const { dir } = await started()
    const folder = saveFolder(path.join(dir, 'saves'))
    for (const slot of ['../escape', 'Auto', 'a/b', '', 'nul', 'con', 'com1', 7, null]) {
      await expect(folder.write(slot, '{}')).rejects.toThrow('is not a save slot')
      await expect(folder.read(slot)).rejects.toThrow('is not a save slot')
      await expect(folder.remove(slot)).rejects.toThrow('is not a save slot')
    }
    expect(existsSync(path.join(dir, 'escape.json'))).toBe(false)
  })

  it('refuses a text that is not a string or is larger than MAX_SAVE_BYTES', async () => {
    const { dir } = await started()
    const folder = saveFolder(path.join(dir, 'saves'))
    await expect(folder.write('auto', { not: 'text' })).rejects.toThrow('a save is text')
    await expect(folder.write('auto', 'x'.repeat(MAX_SAVE_BYTES + 1))).rejects.toThrow(`a save may hold up to ${MAX_SAVE_BYTES} bytes`)
    expect(await folder.slots()).toEqual([])
  })

  it('lists only files that are saves', async () => {
    const { dir } = await started()
    const folder = saveFolder(path.join(dir, 'saves'))
    await folder.write('auto', '{}')
    await writeFile(path.join(folder.dir, 'notes.txt'), '')
    await writeFile(path.join(folder.dir, 'Upper.json'), '{}')
    expect(await folder.slots()).toEqual(['auto'])
  })
})

describe('the slot rule (second review of PR #310)', () => {
  // The shell stages with node: builtins only, so it keeps its own copy of the rule: this keeps the two from drifting.
  it('is the engine’s isSaveSlot, name for name', async () => {
    const { dir } = await started()
    const folder = saveFolder(path.join(dir, 'saves'))
    const names = ['auto', 'slot-1', '0_manual', 'a', 'x'.repeat(64), 'x'.repeat(65), 'Auto', '-x', '_x', 'a.json', 'a/b', '../x', 'café', '']
    for (const name of [...names, 'con', 'prn', 'aux', 'nul', 'com0', 'com9', 'lpt1', 'com10', 'console', 'nul_2']) {
      const written = await folder.write(name, '{}').then(
        () => true,
        () => false,
      )
      expect(written, name).toBe(isSaveSlot(name))
    }
  })
})

describe('the preload’s saves over IPC', () => {
  it('reach <userData>/saves through the game’s own page', async () => {
    const { ipc, dir } = await started()
    const api = createDesktopApi(rendererIpc(ipc))
    await api.saves.write('auto', '{"scene":"main"}')
    expect(await readFile(path.join(dir, 'user-data', 'saves', 'auto.json'), 'utf8')).toBe('{"scene":"main"}')
    expect(await api.saves.read('auto')).toBe('{"scene":"main"}')
    expect(await api.saves.read('empty')).toBeNull()
    expect(await api.saves.slots()).toEqual(['auto'])
    await api.saves.remove('auto')
    expect(await api.saves.slots()).toEqual([])
  })

  it('carry a refused write back to the page as a rejection', async () => {
    const { ipc } = await started()
    const api = createDesktopApi(rendererIpc(ipc))
    await expect(api.saves.write('../escape', '{}')).rejects.toThrow('is not a save slot')
  })

  it('read, write and list nothing for a frame outside app://game/', async () => {
    const { ipc, dir } = await started()
    const foreign = { returnValue: undefined as unknown, senderFrame: { url: 'https://evil.example/' } }
    await listener(ipc, 'handle:waica:save-write')(foreign, 'auto', '{}')
    expect(existsSync(path.join(dir, 'user-data', 'saves'))).toBe(false)
    await createDesktopApi(rendererIpc(ipc)).saves.write('auto', '{"mine":1}')
    expect(await listener(ipc, 'handle:waica:save-read')(foreign, 'auto')).toBeNull()
    expect(await listener(ipc, 'handle:waica:save-slots')(foreign)).toEqual([])
    await listener(ipc, 'handle:waica:save-remove')(foreign, 'auto')
    expect(existsSync(path.join(dir, 'user-data', 'saves', 'auto.json'))).toBe(true)
  })
})
