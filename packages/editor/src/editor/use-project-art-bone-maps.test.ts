// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemFS } from '../fs/project-fs'
import { useProjectArt, type ProjectArt } from './use-project-art'

// Issue #449: the bone maps of src/game.json, read beside the project's art.

afterEach(cleanup)

const LIBRARY = { hips: 'Hips', bones: { pelvis: 'Hips' } }

/** A project of one image and the given src/game.json. */
async function projectWith(gameJson: string | null): Promise<MemFS> {
  const fs = new MemFS('proj', gameJson === null ? {} : { 'src/game.json': gameJson })
  await fs.writeFile('src/art/hero.png', new Uint8Array([1]))
  return fs
}

interface MountedArt {
  readonly current: ProjectArt
}

const mount = (fs: MemFS): MountedArt => renderHook(() => useProjectArt(fs), { reactStrictMode: true }).result

/** The hook over `fs` once its art loaded. */
async function loaded(fs: MemFS): Promise<MountedArt> {
  const mounted = mount(fs)
  await waitFor(() => expect(mounted.current.art).toHaveLength(1))
  return mounted
}

/** What the hook gives once it read the bone maps again. */
async function refreshed(mounted: MountedArt): Promise<ProjectArt> {
  await act(() => mounted.current.refreshBoneMaps())
  return mounted.current
}

describe('useProjectArt bone maps (issue #449)', () => {
  it('reads them from src/game.json, and again when asked, without another scan of the art', async () => {
    const fs = await projectWith(JSON.stringify({ boneMaps: { library: LIBRARY } }))
    const mounted = await loaded(fs)
    const { boneMaps, loads } = mounted.current
    expect(boneMaps).toEqual({ library: LIBRARY })
    expect((await refreshed(mounted)).boneMaps).toBe(boneMaps)

    await fs.writeText('src/game.json', JSON.stringify({ boneMaps: { library: LIBRARY, other: LIBRARY } }))
    const { boneMaps: next, loads: after } = await refreshed(mounted)
    expect([Object.keys(next), after]).toEqual([['library', 'other'], loads])
  })

  it('keeps the ones read while a scan that began before is still reading the art', async () => {
    const fs = await projectWith('{}')
    const readFile = fs.readFile.bind(fs)
    const arrivals: (() => void)[] = []
    vi.spyOn(fs, 'readFile').mockImplementation(async (path) => {
      if (path.startsWith('src/art/')) await new Promise<void>((resolve) => arrivals.push(resolve))
      return readFile(path)
    })
    const mounted = mount(fs)
    await waitFor(() => expect(arrivals).toHaveLength(2)) // StrictMode mounts twice.
    await fs.writeText('src/game.json', JSON.stringify({ boneMaps: { library: LIBRARY } }))
    expect((await refreshed(mounted)).art).toEqual([])
    for (const arrive of arrivals) arrive()

    await waitFor(() => expect(mounted.current.art).toHaveLength(1))
    expect(mounted.current.boneMaps).toEqual({ library: LIBRARY })
  })
})

describe('useProjectArt with no bone maps to read (issue #449)', () => {
  it.each([
    ['no file', null],
    ['a half-written file', '{ "boneMaps": {'],
    ['no bone maps', '{}'],
    ['null for them', '{ "boneMaps": null }'],
    ['a list of them', '{ "boneMaps": [] }'],
    ['text for them', '{ "boneMaps": "library" }'],
  ])('has none with %s, and the art loads all the same', async (_case, text) => {
    expect((await loaded(await projectWith(text))).current.boneMaps).toEqual({})
  })

  it('has none while the file cannot be read, and the art loads all the same', async () => {
    const fs = await projectWith(null)
    vi.spyOn(fs, 'readText').mockRejectedValue(new Error('denied'))

    expect((await loaded(fs)).current.boneMaps).toEqual({})
  })
})
