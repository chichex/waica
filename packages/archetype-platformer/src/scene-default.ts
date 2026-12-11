import type { SceneJson } from '@waica/engine'

/** Clips matching the platformer state graph, applied to the placeholder dog. */
export const DOG_SPRITE = {
  texture: 'waica:dog',
  cols: 4,
  rows: 4,
  width: 1.4,
  height: 1.4,
  clips: {
    idle: { frames: [0, 1, 2, 3], fps: 5 },
    run: { frames: [4, 5, 6, 7], fps: 10 },
    jump: { frames: [8, 9], fps: 8, loop: false },
    fall: { frames: [12, 13], fps: 8 },
  },
  initialClip: 'idle',
}

/**
 * The platformer archetype's starting scene, as data: prefab refs plus the
 * per-entity overrides that differ from the prefab. This is what the wizard
 * copies into `src/scenes/main.scene.json` and what the editor edits.
 */
export const PLATFORMER_SCENE: SceneJson = {
  waicaScene: 3,
  camera: {
    position: [0, -1],
    zoom: 12,
    follow: 'Player',
    // Clamped to the walls and the ground so falling out of the level
    // happens off-screen: the view bottom (-7) sits just under the ground
    // (bottom edge -6), above the kill height (-8).
    limits: { minX: -16, maxX: 26, minY: -7, maxY: 5 },
  },
  // Pixel art stays crisp while the camera follows (ADR 0040): the camera is
  // drawn from whole pixels, and under a fixed resolution the frame is drawn
  // at it and scaled by whole numbers.
  render: { pixelPerfect: true },
  entities: [
    { name: 'Player', prefab: 'characters/player', position: [0, -1] },
    {
      name: 'Ground-A',
      prefab: 'tiles/platform',
      position: [-6, -5],
      overrides: { Sprite: { width: 16, height: 2 }, Solid: { width: 16, height: 2 } },
    },
    {
      name: 'Ground-B',
      prefab: 'tiles/platform',
      position: [16, -5],
      overrides: { Sprite: { width: 16, height: 2 }, Solid: { width: 16, height: 2 } },
    },
    // Moves back and forth over the pit between the two grounds: ride it
    // across, through Coin-3 above its path (issue #315).
    {
      name: 'Shuttle-1',
      prefab: 'tiles/shuttle',
      position: [3.5, -2.5],
      overrides: { MovingPlatform: { path: [[3, 0]] } },
    },
    { name: 'Platform-2', prefab: 'tiles/platform', position: [9.5, -0.5] },
    // One-way: jump up through it from the ground, stand on it to reach
    // Coin-1, and hold down while jumping to drop back through.
    { name: 'Ledge-1', prefab: 'tiles/ledge', position: [-5.5, -2.125] },
    // A one-way lift by the left wall up to Coin-7: jump up through it from
    // the ground, ride it, or hold down while jumping to drop off it.
    {
      name: 'Lift-1',
      prefab: 'tiles/lift',
      position: [-12.5, -2.5],
      overrides: { MovingPlatform: { path: [[0, 5]] } },
    },
    {
      name: 'Platform-4',
      prefab: 'tiles/block',
      position: [14, 1.5],
      overrides: { Sprite: { width: 3, height: 0.5 }, Solid: { width: 3, height: 0.5 } },
    },
    // A ramp up to a plateau at the right wall: walk up it and back down.
    { name: 'Ramp-1', prefab: 'tiles/ramp', position: [18.5, -3] },
    {
      name: 'Plateau',
      prefab: 'tiles/block',
      position: [22.5, -3],
      overrides: { Sprite: { width: 4 }, Solid: { width: 4 } },
    },
    {
      name: 'Wall-Left',
      prefab: 'tiles/block',
      position: [-15.5, 0],
      overrides: { Sprite: { height: 12 }, Solid: { height: 12 } },
    },
    {
      name: 'Wall-Right',
      prefab: 'tiles/block',
      position: [25.5, 0],
      overrides: { Sprite: { height: 12 }, Solid: { height: 12 } },
    },
    { name: 'Coin-1', prefab: 'objects/coin', position: [-5.5, -0.5] },
    { name: 'Coin-2', prefab: 'objects/coin', position: [-2, -3.2] },
    { name: 'Coin-3', prefab: 'objects/coin', position: [5, -1.7] },
    { name: 'Coin-4', prefab: 'objects/coin', position: [9.5, 0.3] },
    { name: 'Coin-5', prefab: 'objects/coin', position: [14, 2.3] },
    { name: 'Coin-6', prefab: 'objects/coin', position: [22.5, -1.2] },
    { name: 'Coin-7', prefab: 'objects/coin', position: [-12.5, 3.3] },
    {
      name: 'Slime-1',
      prefab: 'characters/slime',
      position: [-9, -3.55],
      overrides: { Patrol: { speed: 1.5 } },
    },
    {
      name: 'Slime-2',
      prefab: 'characters/slime',
      position: [12.5, -3.55],
      overrides: { Patrol: { distance: 2.5, speed: 2.5 } },
    },
    // Fires west along the ground from the far end, past Coin-6 (issue #201).
    { name: 'Turret', prefab: 'objects/turret', position: [23, -3.5], scale: [-1, 1, 1] },
  ],
  ui: ['coin-counter'],
}

/**
 * The blank-start variant: same camera framing and pixel-perfect drawing,
 * zero entities. No `follow` because there is no Player yet — the editor's
 * palette places the first one.
 */
export const PLATFORMER_BLANK_SCENE: SceneJson = {
  waicaScene: 3,
  camera: { position: [0, -1], zoom: 12 },
  render: { pixelPerfect: true },
  entities: [],
}
