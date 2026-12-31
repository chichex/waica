import { afterEach, expect, it, vi } from 'vitest'
import { GamePost } from './post-effects.js'
import { AMBIENT_OCCLUSION_DEFAULTS } from './scene-render-options.js'
import type { SceneRenderJson } from './scene.js'

afterEach(() => {
  vi.restoreAllMocks()
})

/** The Post Effects of a scene with this render block, as a load leaves them. */
function postOf(render: SceneRenderJson): GamePost {
  const post = new GamePost()
  post.loadScene(render)
  return post
}

it('ambient occlusion (issue #451): is what a 3D scene declares, with the defaults for what it leaves out', () => {
  expect(postOf({ space: '3d' }).ambientOcclusion).toBeNull()
  expect(postOf({ space: '3d', post: { ambientOcclusion: {} } }).ambientOcclusion).toEqual(AMBIENT_OCCLUSION_DEFAULTS)
  expect(postOf({ space: '3d', post: { ambientOcclusion: { radius: 2 } } }).ambientOcclusion).toEqual({ intensity: 1, radius: 2 })
})

it('ambient occlusion (issue #451): turns on live in a 3D scene that declares none, changes field by field, clamped, and off with null', () => {
  const post = postOf({ space: '3d' })
  post.ambientOcclusion = {}
  expect(post.ambientOcclusion).toEqual(AMBIENT_OCCLUSION_DEFAULTS)
  post.ambientOcclusion = { intensity: 9 }
  post.ambientOcclusion = { radius: 0.8 }
  expect(post.ambientOcclusion).toEqual({ intensity: 2, radius: 0.8 })
  post.ambientOcclusion = null
  expect(post.ambientOcclusion).toBeNull()
})

it('ambient occlusion (issue #451): needs no pass over the finished frame, so alone it leaves the frame on the canvas', () => {
  const post = postOf({ space: '3d', post: { ambientOcclusion: {} } })
  expect(post.active).toBe(false)
  post.exposure = 2
  expect(post.active).toBe(true)
})

it('ambient occlusion (issue #451): dies with its scene', () => {
  const post = postOf({ space: '3d', post: { ambientOcclusion: {} } })
  post.loadScene({ space: '3d' })
  expect(post.ambientOcclusion).toBeNull()
  post.ambientOcclusion = {}
  post.unloadScene()
  expect(post.ambientOcclusion).toBeNull()
})

it('ambient occlusion (issue #451): stays off in a 2D scene, with one warning per scene', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const post = new GamePost()
  for (const loads of [1, 2]) {
    post.loadScene({ post: { ambientOcclusion: {} } })
    post.ambientOcclusion = { intensity: 2 }
    expect(post.ambientOcclusion).toBeNull()
    expect(warn).toHaveBeenCalledTimes(loads)
  }
  expect(warn).toHaveBeenLastCalledWith('[waica] post.ambientOcclusion needs a 3D scene; it is ignored')
})

it('updates depth of field live, then goes back to the new scene’s own configuration', () => {
  const post = new GamePost()
  post.loadScene({ space: '3d' })
  post.depthOfField = {}
  expect(post.depthOfField).toEqual({ focusDistance: null, maxRadius: 6 })
  expect(post.active).toBe(true)
  post.depthOfField = { maxRadius: 2 }
  post.depthOfField = { focusDistance: 8 }
  expect(post.depthOfField).toEqual({ focusDistance: 8, maxRadius: 2 })
  post.depthOfField = { focusDistance: null, maxRadius: 0 }
  expect(post.depthOfField).toEqual({ focusDistance: null, maxRadius: 0 })
  expect(post.active).toBe(false)
  post.depthOfField = null
  expect(post.depthOfField).toBeNull()
  post.loadScene({ space: '3d', post: { depthOfField: { focusDistance: 3 } } })
  expect(post.depthOfField).toEqual({ focusDistance: 3, maxRadius: 6 })
  post.depthOfField = { maxRadius: 12 }
  post.loadScene({ space: '3d' })
  expect(post.depthOfField).toBeNull()
  expect(post.active).toBe(false)
})

it('rejects invalid patches without enabling or changing the effect, and refuses it in 2D', () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const post = new GamePost()
  post.loadScene({ space: '3d' })
  post.depthOfField = { focusDistance: NaN }
  expect(post.depthOfField).toBeNull()
  post.depthOfField = { focusDistance: 4 }
  post.depthOfField = { focusDistance: 5, maxRadius: -1 }
  expect(post.depthOfField).toEqual({ focusDistance: 4, maxRadius: 6 })
  post.loadScene({ post: { depthOfField: {} } })
  post.depthOfField = {}
  expect(post.depthOfField).toBeNull()
  expect(post.active).toBe(false)
})
