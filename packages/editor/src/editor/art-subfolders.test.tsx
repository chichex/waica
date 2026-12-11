// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createElement, StrictMode, useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SceneEntityJson } from '@waica/engine'
import { MemFS } from '../fs/project-fs'
import { ArtSubfoldersNotice } from './ArtSubfoldersNotice'
import { renderInspector } from './inspector-test-support'
import { importForPick, isPickableImage, isShippedArt, useProjectArt, type ArtItem, type ProjectArt } from './use-project-art'

afterEach(cleanup)

const FLAT = "const artFiles = import.meta.glob<string>('./art/*', { eager: true })\n"
const RECURSIVE = FLAT.replace('./art/*', './art/**/*')
const BYTES = new Uint8Array([1])

async function projectWith(main: string): Promise<MemFS> {
  const fs = new MemFS('proj', {})
  await fs.writeFile('src/main.ts', new TextEncoder().encode(main))
  await fs.writeFile('src/art/hero.png', BYTES)
  await fs.writeFile('src/art/enemies/slime.png', BYTES)
  return fs
}

async function mount(fs: MemFS) {
  let latest: ProjectArt | undefined
  function Harness() {
    const art = useProjectArt(fs)
    useEffect(() => {
      latest = art
    })
    return null
  }
  render(createElement(StrictMode, null, createElement(Harness)))
  await waitFor(() => expect(latest?.loads).toBeGreaterThan(0))
  return () => latest as ProjectArt
}

const pickable = (art: ProjectArt): string[] => art.art.filter(isPickableImage).map((item) => item.uri).sort()

describe('art in src/art subfolders (ADR 0049)', () => {
  it('offers it when src/main.ts globs subfolders', async () => {
    const art = await mount(await projectWith(RECURSIVE))
    expect(pickable(art())).toEqual(['src/art/enemies/slime.png', 'src/art/hero.png'])
  })

  it('does not offer it when src/main.ts globs one level, though the library still lists it', async () => {
    const art = await mount(await projectWith(FLAT))
    expect(pickable(art())).toEqual(['src/art/hero.png'])
    expect(art().art).toHaveLength(2)
  })

  it('never picks an imported file the build would skip, and says why', async () => {
    const alert = vi.fn()
    vi.stubGlobal('alert', alert)
    const bat = { file: new File(['x'], 'bat.png'), relativePath: 'foes/bat.png' }
    const flat = await mount(await projectWith(FLAT))
    expect(await importForPick([bat], bat, flat().importArt)).toBeNull()
    expect(alert).toHaveBeenCalledWith(expect.stringContaining('src/art/foes/bat.png'))
    alert.mockClear()
    cleanup()
    const recursive = await mount(await projectWith(RECURSIVE))
    expect(await importForPick([bat], bat, recursive().importArt)).toBe('src/art/foes/bat.png')
    expect(alert).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

const item = (path: string, kind: ArtItem['kind'], extra: Partial<ArtItem> = {}): ArtItem => ({
  label: path.split('/').at(-1) ?? path,
  url: `blob:${path}`,
  uri: path,
  path,
  kind,
  ...extra,
})

describe('pickers', () => {
  const ART = [
    item('src/art/models/tree.glb', 'model'),
    item('src/art/old/tree.glb', 'model', { unbuilt: true }),
    item('public/oak.glb', 'model'),
  ]

  it('names a nested model by its folder and hides what the build skips', () => {
    const entity: SceneEntityJson = { name: 'Crate', components: [{ type: 'Model', props: {} }] }
    renderInspector({ kind: 'entity', sceneName: 'main', entity }, { art: ART })

    const select = screen.getByRole('combobox', { name: /model file/i })
    expect(within(select).getAllByRole('option').map((option) => option.textContent))
      .toEqual(['none (use the shape)', 'models/tree.glb'])
  })

  it('treats public/ and unbuilt files as not shipped', () => {
    expect(ART.map(isShippedArt)).toEqual([true, false, false])
  })
})

describe('ArtSubfoldersNotice', () => {
  const skipped = [item('src/art/enemies/slime.png', 'image', { unbuilt: true })]

  it('stays quiet when every file is built', () => {
    const { container } = render(
      <ArtSubfoldersNotice fs={new MemFS('proj', {})} art={[item('src/art/hero.png', 'image')]} onFixed={() => {}} />,
    )
    expect(container.textContent).toBe('')
  })

  it('rewrites the one-level glob in src/main.ts when asked, and rescans', async () => {
    const fs = await projectWith(FLAT)
    const onFixed = vi.fn()
    render(<ArtSubfoldersNotice fs={fs} art={skipped} onFixed={onFixed} />)

    fireEvent.click(screen.getByRole('button', { name: 'Include subfolders' }))

    await waitFor(() => expect(onFixed).toHaveBeenCalled())
    expect(new TextDecoder().decode((await fs.readFile('src/main.ts')) ?? undefined)).toBe(RECURSIVE)
  })

})

describe('ArtSubfoldersNotice, pressed again', () => {
  const skipped = [item('src/art/enemies/slime.png', 'image', { unbuilt: true })]

  it('takes a second click before the rescan as already done', async () => {
    const fs = await projectWith(FLAT)
    const onFixed = vi.fn()
    render(<ArtSubfoldersNotice fs={fs} art={skipped} onFixed={onFixed} />)
    const button = screen.getByRole('button', { name: 'Include subfolders' })

    fireEvent.click(button)
    await waitFor(() => expect(onFixed).toHaveBeenCalledTimes(1))
    fireEvent.click(button)

    await waitFor(() => expect(onFixed).toHaveBeenCalledTimes(2))
    expect(screen.queryByText(/by hand/)).toBeNull()
  })

  it('rescans on the same button once the glob was changed by hand', async () => {
    const fs = await projectWith("import.meta.glob('./art/*.png')\n")
    const onFixed = vi.fn()
    render(<ArtSubfoldersNotice fs={fs} art={skipped} onFixed={onFixed} />)
    fireEvent.click(screen.getByRole('button', { name: 'Include subfolders' }))
    await screen.findByText(/by hand/)

    await fs.writeFile('src/main.ts', new TextEncoder().encode(RECURSIVE))
    fireEvent.click(screen.getByRole('button', { name: 'Include subfolders' }))

    await waitFor(() => expect(onFixed).toHaveBeenCalled())
    expect(screen.queryByText(/by hand/)).toBeNull()
  })

  it('says what to change by hand when src/main.ts has another glob', async () => {
    const fs = await projectWith("import.meta.glob('./art/*.png')\n")
    render(<ArtSubfoldersNotice fs={fs} art={skipped} onFixed={() => {}} />)

    fireEvent.click(screen.getByRole('button', { name: 'Include subfolders' }))

    expect(await screen.findByText(/by hand/)).toBeDefined()
  })
})
