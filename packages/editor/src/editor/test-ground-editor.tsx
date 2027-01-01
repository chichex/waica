import { act, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, vi } from 'vitest'
import { Model, THREE, type PrefabChildJson, type SceneEntityJson, type SceneJson } from '@waica/engine'
import { gray16, groundEntity, pngResponse, weightPng } from '../../../engine/src/assets/test-heightmap'
import { installEditorDevHook } from '../dev-hook'
import { MemFS } from '../fs/project-fs'
import { installEditorGlobals, MAIN, openEditor, readScene } from './test-editor-harness'
import { installViewportHost, removeViewportHost } from './test-viewport'
import { saveWorkspace } from './workspace'

export const urls = new Map<string, Blob>()
export const loadTexture = vi.fn<THREE.TextureLoader['load']>()

export function installGroundEditorTest(): void {
  installEditorGlobals()
  let uninstall = (): void => {}
  beforeEach(() => {
    installViewportHost()
    uninstall = installEditorDevHook(() => {})
    mockGroundAssets()
  })
  afterEach(() => {
    uninstall()
    removeViewportHost()
    urls.clear()
    vi.restoreAllMocks()
  })
}

function mockGroundAssets(): void {
  urls.clear()
  loadTexture.mockReset()
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    if (!(blob instanceof Blob)) throw new Error('expected project art bytes')
    const url = `blob:ground-test-${urls.size}`
    urls.set(url, blob)
    return url
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const blob = urls.get(url)
    return blob ? pngResponse(new Uint8Array(await blob.arrayBuffer())) : new Response(null, { status: 404 })
  }))
  loadTexture.mockImplementation((url, loaded) => {
    const texture = new THREE.Texture(new Image(2, 2))
    texture.name = url
    loaded?.(texture)
    return texture
  })
  vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation(loadTexture)
}

export const PREFAB = 'src/objects/hill.object.json'
export const live = (name = 'Ground') => window.__waicaEditor?.viewportGame()?.find(name)?.get(Model)
export const treeGround = () => screen.getByRole('button', { name: /Ground$/ })

interface GroundProjectOptions {
  space?: '2d' | '3d'
  prefab?: Record<string, unknown>
  children?: PrefabChildJson[]
}

export async function project(entities: SceneEntityJson[], { space = '3d', prefab, children }: GroundProjectOptions = {}) {
  const scene: SceneJson = { waicaScene: 3, render: { space }, entities }
  const fs = new MemFS('ground-editor', {
    'src/game.json': JSON.stringify({ waicaGame: 1, archetype: 'third-person' }),
    'src/main.ts': "import.meta.glob('./art/*')",
    [MAIN]: JSON.stringify(scene),
    ...(prefab && { [PREFAB]: JSON.stringify({ waicaPrefab: 1, type: 'object', components: groundEntity('Ground', prefab).components, children }) }),
  })
  const heights = await gray16([[0, 65535], [0, 65535]])
  await fs.writeFile('src/art/hill.png', heights)
  await fs.writeFile('src/art/rock.png', await weightPng())
  await fs.writeFile('src/art/nested/hidden.png', heights)
  await fs.writeFile('public/served.png', heights)
  await fs.writeFile('public/served-rock.png', await weightPng())
  await fs.writeFile('public/wrong.png', new Uint8Array(32))
  await fs.writeFile('public/hill#1.png', heights)
  await fs.writeFile('src/art/not-png.jpg', heights)
  saveWorkspace(fs.name, MAIN, { kind: 'scene', path: MAIN })
  return fs
}

export async function savedScene(fs: MemFS): Promise<SceneJson> {
  await act(async () => {
    fireEvent(window, new Event('pagehide'))
    await Promise.resolve()
  })
  return readScene(fs, MAIN)
}

export async function savedGround(fs: MemFS): Promise<SceneEntityJson | undefined> {
  return (await savedScene(fs)).entities.find(({ name }) => name === 'Ground')
}

export async function expectLayers(fs: MemFS, expected: unknown): Promise<void> {
  await vi.waitFor(() => {
    expect(live()?.groundMaterials).toEqual(expected)
    expect(live()?.root?.children).toHaveLength(1)
  })
  expect((await savedGround(fs))?.components?.[0]?.props?.groundMaterials).toEqual(expected)
}

export async function openGround(fs: MemFS) {
  const editor = openEditor(fs)
  await editor.user.click(await screen.findByRole('button', { name: /Ground$/ }))
  return editor
}

export function mainSceneButton() {
  const scenes = within(screen.getByRole('region', { name: 'Scenes' }))
  scenes.getByRole('button', { name: /Camera$/ }) // the scene's subtree has loaded
  return scenes.getByRole('button', { name: /main$/ })
}
