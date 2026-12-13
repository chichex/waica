// The public API of @waica/engine, one barrel per area under api/ (issue
// #341). A new export goes in its area's barrel, never here; an area that
// outgrows its barrel splits into two.
export * from './api/game.js'
export * from './api/entities.js'
export * from './api/scenes.js'
export * from './api/logic.js'
export * from './api/assets.js'
export * from './api/audio.js'
export * from './api/animation.js'
export * from './api/rendering.js'
export * from './api/lighting.js'
export * from './api/camera.js'
export * from './api/collision.js'
export * from './api/physics.js'
export * from './api/input.js'
export * from './api/ui.js'
export * from './api/runtime.js'
export * from './api/platform.js'
export * from './saves/index.js'

// Explicit escape hatch while our own API grows: a single source of three
// for the whole workspace. The thesis is that three stays an implementation detail.
// It is the WebGPU build the engine draws with (ADR 0025): no classic WebGL renderer,
// and node materials (TSL) instead of GLSL shaders.
export * as THREE from 'three/webgpu'
