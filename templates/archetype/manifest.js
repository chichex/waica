// @ts-check
// The archetype's manifest (ADR 0002, format 1 of ADR 0051), free of asset
// imports: the editor loads this entry in the browser and the MCP loads it in
// Node, so it imports nothing but @waica/engine, @waica/behaviors, three and
// its own files, and names its art by file under assets/.
import { AnimatedSprite, Hitbox, Sprite, StateMachine } from '@waica/engine'
import { Collectible, TOPDOWN_PLAYER_ROLE, TOPDOWN_PLAYER_STATE_GRAPH, TopDownMotor } from '@waica/behaviors'
import { Bobber } from './bobber.js'

/** @typedef {import('@waica/engine').ArchetypeManifest} ArchetypeManifest */
/** @typedef {import('@waica/engine').PrefabJson} PrefabJson */
/** @typedef {import('@waica/engine').SceneJson} SceneJson */

/** Its art: each file under assets/, the uri its prefabs name it by, and its kind. */
const ART = [
  { file: 'hero.png', uri: 'arena:hero', kind: 'image' },
  { file: 'gem.png', uri: 'arena:gem', kind: 'image' },
  { file: 'floor.png', uri: 'arena:floor', kind: 'image' },
]

/** @type {Record<string, PrefabJson>} */
const PREFABS = {
  'characters/player': {
    waicaPrefab: 1,
    type: 'character',
    components: [
      {
        type: 'AnimatedSprite',
        props: {
          texture: 'arena:hero',
          cols: 2,
          rows: 1,
          width: 1,
          height: 1,
          // East-facing art only: the animation contract mirrors west and reuses east for north and south.
          clips: { 'idle-e': { frames: [0], fps: 2 }, 'walk-e': { frames: [0, 1], fps: 8 } },
          initialClip: 'idle-e',
        },
      },
      { type: 'TopDownMotor' },
      { type: 'StateMachine', props: { role: 'player', initial: TOPDOWN_PLAYER_STATE_GRAPH.initial, states: TOPDOWN_PLAYER_STATE_GRAPH.states } },
      { type: 'Hitbox', props: { layer: 'player', collidesWith: ['*'], width: 0.7, height: 0.7 } },
    ],
  },
  'objects/gem': {
    waicaPrefab: 1,
    type: 'object',
    components: [
      { type: 'Sprite', props: { texture: 'arena:gem', width: 0.7, height: 0.7 } },
      { type: 'Bobber', props: { height: 0.15, speed: 1 } },
      { type: 'Hitbox', props: { layer: 'collectible', collidesWith: ['player'], width: 0.5, height: 0.5 } },
      { type: 'Collectible', props: { value: 1 } },
    ],
  },
  'tiles/floor': {
    waicaPrefab: 1,
    type: 'tile',
    components: [{ type: 'Sprite', props: { texture: 'arena:floor', width: 1, height: 1, layer: -1 } }],
  },
}

/** @type {SceneJson} */
const SCENE = {
  waicaScene: 3,
  render: { sort: 'y' },
  camera: { position: [0, 0], zoom: 24 },
  entities: [
    { name: 'Floor', prefab: 'tiles/floor', position: [0, 0], overrides: { Sprite: { width: 20, height: 12 } } },
    { name: 'Player', prefab: 'characters/player', position: [0, -2] },
    { name: 'Gem-1', prefab: 'objects/gem', position: [-5, 2] },
    { name: 'Gem-2', prefab: 'objects/gem', position: [0, 3] },
    { name: 'Gem-3', prefab: 'objects/gem', position: [5, 2] },
  ],
  ui: ['gem-counter'],
}

const GEM_COUNTER = `<style>
  .gem-counter { position: absolute; top: 12px; left: 12px; font: 600 20px system-ui, sans-serif; color: #7ff3e6; text-shadow: 0 1px 3px #000a; user-select: none; }
</style>
<div class="gem-counter">💎 {{points}}</div>
`

/** Where a uri's file sits inside this package: Node tooling reads art from here. */
const PACKAGE_ASSETS = Object.fromEntries(ART.map((art) => [art.uri, `assets/${art.file}`]))

const ICONS = /** @type {Record<string, string>} */ ({ player: '🧑', gem: '💎', floor: '▩' })

/** One palette piece per prefab, named after it. */
const PALETTE = Object.entries(PREFABS).map(([ref, prefab]) => {
  const base = ref.slice(ref.indexOf('/') + 1)
  return {
    label: base,
    icon: ICONS[base] ?? '▣',
    category: prefab.type,
    make: () => ({ name: base.charAt(0).toUpperCase() + base.slice(1), prefab: ref }),
  }
})

/** @satisfies {ArchetypeManifest} */
export const ARCHETYPE = {
  waicaArchetype: 1,
  id: 'arena',
  label: 'Gem arena',
  space: '2d',
  scene: SCENE,
  blankScene: { waicaScene: 3, render: { sort: 'y' }, camera: { position: [0, 0], zoom: 24 }, entities: [] },
  registry: {
    components: { Sprite, AnimatedSprite, Hitbox, StateMachine, TopDownMotor, Collectible, Bobber },
    resolveAsset: (/** @type {string} */ uri) => PACKAGE_ASSETS[uri] ?? uri,
    prefabs: PREFABS,
    ui: { 'gem-counter': GEM_COUNTER },
  },
  palette: PALETTE,
  prefabs: PREFABS,
  art: ART,
  entityIcons: { TopDownMotor: '🧑', Bobber: '💎' },
  bindings: {
    up: ['ArrowUp', 'KeyW', 'Gamepad:LeftStickUp', 'Gamepad:DPadUp'],
    down: ['ArrowDown', 'KeyS', 'Gamepad:LeftStickDown', 'Gamepad:DPadDown'],
    left: ['ArrowLeft', 'KeyA', 'Gamepad:LeftStickLeft', 'Gamepad:DPadLeft'],
    right: ['ArrowRight', 'KeyD', 'Gamepad:LeftStickRight', 'Gamepad:DPadRight'],
  },
  actionLabels: { up: 'Move up', down: 'Move down', left: 'Move left', right: 'Move right' },
  bundle: { roles: { player: TOPDOWN_PLAYER_ROLE } },
  animation: {
    directions: ['n', 's', 'e', 'w'],
    fallbacks: { w: { dir: 'e', flip: true }, n: { dir: 'e' }, s: { dir: 'e' } },
    contract: { required: ['idle'], fallbacks: { walk: 'idle', attack: 'idle', hurt: 'idle', death: 'idle' } },
  },
}
