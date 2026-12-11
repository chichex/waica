import type { PrefabJson } from '@waica/engine'
import { NPC_STATE_GRAPH, TOPDOWN_PLAYER_STATE_GRAPH } from '@waica/behaviors'
import { HERO_SPRITE } from './scene-default.js'

/** The hero's walking dust: faint puffs left behind, drifting up and fading. */
const WALK_DUST = {
  rate: 16,
  emitting: false,
  lifetime: 0.6,
  positionSpread: [0.2, 0.08],
  velocity: [0, 0.25],
  velocitySpread: [0.35, 0.2],
  space: 'world',
  seed: 13,
  capacity: 48,
  width: 0.16,
  height: 0.16,
  startScale: 0.8,
  endScale: 1.8,
  startColor: 0xe0cfa8,
  endColor: 0xb8a888,
  startAlpha: 0.45,
  endAlpha: 0,
  layer: -0.5,
}

/**
 * The archetype's reusable entity templates, keyed by ref ('tiles/tree').
 * Scenes reference these and override per-entity props; the palette derives
 * its pieces from this catalog.
 *
 * Ground tiles draw on negative layers so the y-sort pass never weaves
 * them between characters: meadow (-2), then decor tiles (-1), then
 * everything that occludes at 0.
 */
export const TOPDOWN_PREFABS: Record<string, PrefabJson> = {
  'characters/player': {
    waicaPrefab: 1,
    type: 'character',
    components: [
      { type: 'AnimatedSprite', props: HERO_SPRITE },
      { type: 'TopDownMotor' },
      {
        type: 'StateMachine',
        props: {
          role: 'player',
          initial: TOPDOWN_PLAYER_STATE_GRAPH.initial,
          states: TOPDOWN_PLAYER_STATE_GRAPH.states,
        },
      },
      {
        type: 'Hitbox',
        props: { layer: 'player', collidesWith: ['*'], width: 0.8, height: 0.8 },
      },
      { type: 'Respawnable' },
      { type: 'Health', props: { max: 3, invulnerability: 1 } },
      // A soft dust trail: a continuous emitter authored with
      // emitting: false, switched on by DustTrail only while walking.
      // Layer -0.5 sits between the ground tiles and the characters.
      { type: 'ParticleEmitter', props: WALK_DUST },
      { type: 'DustTrail', props: { state: 'walk' } },
    ],
  },
  'characters/villager': {
    waicaPrefab: 1,
    type: 'character',
    components: [
      {
        type: 'AnimatedSprite',
        props: {
          texture: 'waica:npc',
          cols: 3,
          rows: 3,
          spacingX: 1,
          spacingY: 1,
          width: 1.2,
          height: 1.2,
          clips: {
            // The plain 'idle' is what a code-free NPC plays (it has no
            // facing provider); the directional clips are ready for the
            // day a project gives it a motor.
            idle: { frames: [0], fps: 2 },
            'idle-s': { frames: [0], fps: 2 },
            'idle-n': { frames: [3], fps: 2 },
            'idle-e': { frames: [6], fps: 2 },
            'walk-s': { frames: [1, 0, 2, 0], fps: 8 },
            'walk-n': { frames: [4, 3, 5, 3], fps: 8 },
            'walk-e': { frames: [7, 6, 8, 6], fps: 8 },
          },
          initialClip: 'idle',
        },
      },
      {
        type: 'StateMachine',
        props: {
          role: 'npc',
          initial: NPC_STATE_GRAPH.initial,
          states: NPC_STATE_GRAPH.states,
        },
      },
      { type: 'Interactable', props: { line: 'Hello, traveler!', radius: 1.5 } },
      // Villagers block the way like any solid prop.
      { type: 'Solid', props: { width: 0.8, height: 0.5 } },
    ],
  },
  'characters/blob': {
    waicaPrefab: 1,
    type: 'character',
    components: [
      {
        type: 'AnimatedSprite',
        props: {
          texture: 'waica:blob',
          cols: 1,
          rows: 1,
          width: 1,
          height: 1,
          clips: { idle: { frames: [0], fps: 2 } },
          initialClip: 'idle',
        },
      },
      { type: 'Patrol', props: { distance: 2, speed: 2 } },
      {
        type: 'StateMachine',
        props: {
          role: 'patroller',
          initial: 'walk',
          states: { walk: { clip: 'idle' } },
        },
      },
      {
        type: 'Hitbox',
        props: { layer: 'enemy', collidesWith: ['player'], width: 0.8, height: 0.7 },
      },
      // No stomping without gravity: any contact hurts.
      { type: 'Hazard', props: { stompable: false, contactDamage: 1 } },
    ],
  },
  // A basin of slime that lets a blob out every 4 s, up to three at once,
  // while the player is within 6 units (issue #201). They come out in
  // front of it, below its Solid.
  'objects/blob-pool': {
    waicaPrefab: 1,
    type: 'object',
    components: [
      { type: 'Sprite', props: { texture: 'waica:pool', width: 1, height: 1 } },
      { type: 'Solid', props: { width: 1, height: 0.6 } },
      {
        type: 'Spawner',
        props: { prefab: 'characters/blob', interval: 4, max: 3, range: 6, offset: [0, -1.2, 0] },
      },
    ],
  },
  'objects/potion': {
    waicaPrefab: 1,
    type: 'object',
    components: [
      {
        type: 'AnimatedSprite',
        props: {
          texture: 'waica:potion',
          cols: 1,
          rows: 1,
          width: 0.7,
          height: 0.7,
          clips: { idle: { frames: [0], fps: 2 } },
          initialClip: 'idle',
        },
      },
      {
        type: 'Hitbox',
        props: { layer: 'collectible', collidesWith: ['player'], width: 0.5, height: 0.5 },
      },
      // Drinking one counts it and gives a heart back (issue #201); it autosaves and stays collected (issue #300).
      { type: 'Collectible', props: { value: 1, heal: 1, autosave: true } },
    ],
  },
  'objects/key': {
    waicaPrefab: 1,
    type: 'object',
    components: [
      {
        type: 'AnimatedSprite',
        props: {
          texture: 'waica:key',
          cols: 1,
          rows: 1,
          width: 0.7,
          height: 0.7,
          clips: { idle: { frames: [0], fps: 2 } },
          initialClip: 'idle',
        },
      },
      {
        type: 'Hitbox',
        props: { layer: 'collectible', collidesWith: ['player'], width: 0.5, height: 0.5 },
      },
      // The player carries keys as a stat (ADR 0034): a gate spends them. It autosaves and stays taken (issue #300).
      { type: 'Collectible', props: { value: 1, stat: 'keys', autosave: true } },
    ],
  },
  'objects/gate': {
    waicaPrefab: 1,
    type: 'object',
    components: [
      { type: 'Sprite', props: { texture: 'waica:gate', width: 1, height: 1 } },
      // The fence's footprint: a gate closes a gap in a fence run.
      { type: 'Solid', props: { width: 1, height: 0.6 } },
      // What a locked gate says; once the key opens it, the gate is gone.
      { type: 'Interactable', props: { line: 'Locked. It needs a key.', radius: 1.2 } },
      // Once open it stays open: the gateOpen stat remembers it, and a Save keeps the stats (issue #300).
      { type: 'Door', props: { trigger: 'interact', key: 'keys', openStat: 'gateOpen' } },
    ],
  },
  'tiles/meadow': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      // The ground plane: a flat field the size you stretch it to, in the
      // grass sheet's dominant green so textured tiles blend on top.
      { type: 'Sprite', props: { width: 1, height: 1, color: 0x38cbab, layer: -2 } },
    ],
  },
  'tiles/grass': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Sprite', props: { texture: 'waica:grass', width: 1, height: 1, layer: -1 } },
    ],
  },
  'tiles/path': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Sprite', props: { texture: 'waica:path', width: 1, height: 1, layer: -1 } },
    ],
  },
  'tiles/water': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Sprite', props: { texture: 'waica:water', width: 1, height: 1, layer: -1 } },
      { type: 'Solid', props: { width: 1, height: 1 } },
    ],
  },
  'tiles/fence': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Sprite', props: { texture: 'waica:fence', width: 1, height: 1 } },
      // Shorter than the art so the player can overlap the top rail a bit,
      // the way top-down fences read.
      { type: 'Solid', props: { width: 1, height: 0.6 } },
    ],
  },
  'tiles/tree': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      // Anchored at the trunk: the 1×2 canopy is drawn upward so the
      // entity Y — the y-sort key — is where the tree meets the ground.
      {
        type: 'Sprite',
        props: { texture: 'waica:tree', width: 1, height: 2, offsetY: 0.5 },
      },
      { type: 'Solid', props: { width: 0.8, height: 0.6 } },
    ],
  },
}
