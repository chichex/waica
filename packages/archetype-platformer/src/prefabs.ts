import type { PrefabJson } from '@waica/engine'
import { PLAYER_STATE_GRAPH } from '@waica/behaviors'
import { DOG_SPRITE } from './scene-default.js'

/** The dog's jump and landing dust: pale, sinking toward the feet, then spreading sideways. */
const GROUND_DUST = {
  rate: 0,
  lifetime: 0.45,
  positionSpread: [0.35, 0.05],
  velocity: [0, -2.2],
  velocitySpread: [2.8, 0.4],
  gravity: [0, 5],
  space: 'world',
  seed: 9,
  capacity: 48,
  width: 0.18,
  height: 0.18,
  startScale: 1,
  endScale: 2,
  startColor: 0xe6d2b0,
  endColor: 0xa08c70,
  startAlpha: 0.8,
  endAlpha: 0,
  layer: -1,
}

/**
 * The archetype's reusable entity templates, keyed by ref ('characters/slime').
 * Scenes reference these and override per-entity props; the palette derives
 * its pieces from this catalog.
 */
export const PLATFORMER_PREFABS: Record<string, PrefabJson> = {
  'characters/player': {
    waicaPrefab: 1,
    type: 'character',
    components: [
      { type: 'AnimatedSprite', props: DOG_SPRITE },
      { type: 'PlatformerMotor' },
      {
        type: 'StateMachine',
        props: {
          role: 'player',
          initial: PLAYER_STATE_GRAPH.initial,
          states: PLAYER_STATE_GRAPH.states,
        },
      },
      {
        type: 'Hitbox',
        props: { layer: 'player', collidesWith: ['*'], width: 0.9, height: 0.95 },
      },
      { type: 'Respawnable' },
      { type: 'Health', props: { max: 3, invulnerability: 1 } },
      { type: 'OutOfBounds', props: { minY: -8 } },
      // Dust at the ground: a burst-only emitter DustPuffs fires on a
      // ground takeoff and on every grounded landing. Layer -1 puts it
      // behind the dog and under the ground tiles, so the puff rises from
      // the floor instead of covering the body.
      { type: 'ParticleEmitter', props: GROUND_DUST },
      { type: 'DustPuffs', props: { jumpCount: 5, landCount: 12 } },
    ],
  },
  'characters/slime': {
    waicaPrefab: 1,
    type: 'character',
    components: [
      {
        type: 'AnimatedSprite',
        props: {
          texture: 'waica:slime',
          cols: 4,
          rows: 1,
          width: 1.1,
          height: 1.1,
          clips: { idle: { frames: [0, 1, 2, 3], fps: 6 } },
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
        props: { layer: 'enemy', collidesWith: ['player'], width: 0.9, height: 0.6 },
      },
      { type: 'Hazard', props: { stompable: true, bounce: 10 } },
      // One point: a stomp still kills it in a single hit, the same as
      // before the damage model existed — now said out loud instead of
      // hardcoded into Hazard. A damage number rises where it was stomped
      // (issue #72); no health bar, which never shows at full health and a
      // one-point slime is never hurt without dying.
      { type: 'Health', props: { max: 1, damageNumber: 'damage-number' } },
    ],
  },
  'objects/coin': {
    waicaPrefab: 1,
    type: 'object',
    components: [
      {
        type: 'AnimatedSprite',
        props: {
          texture: 'waica:coin',
          cols: 4,
          rows: 1,
          width: 0.6,
          height: 0.6,
          clips: { spin: { frames: [0, 1, 2, 3], fps: 8 } },
          initialClip: 'spin',
        },
      },
      {
        type: 'Hitbox',
        props: { layer: 'collectible', collidesWith: ['player'], width: 0.5, height: 0.5 },
      },
      // Collecting it autosaves and it stays collected (issue #300): a new Project's main.ts boots from that save.
      { type: 'Collectible', props: { value: 1, autosave: true } },
    ],
  },
  // A cannon that fires along its facing (issue #201): west at scale -1. It
  // fires on its own while the player is within 7 units, every 1.6 s, and its
  // Solid is a step the player can stand on.
  'objects/turret': {
    waicaPrefab: 1,
    type: 'object',
    components: [
      { type: 'Sprite', props: { width: 1, height: 1, color: 0x6d597a } },
      { type: 'Solid', props: { width: 1, height: 1 } },
      {
        type: 'Shooter',
        props: { projectile: 'objects/cannonball', range: 7, cooldown: 1.6, muzzle: 0.7 },
      },
    ],
  },
  // Slow enough to jump over; it hurts the player and stops at a Solid.
  'objects/cannonball': {
    waicaPrefab: 1,
    type: 'object',
    components: [
      { type: 'Sprite', props: { width: 0.35, height: 0.35, color: 0xe76f51, layer: 3 } },
      {
        type: 'Hitbox',
        props: { layer: 'projectile', collidesWith: ['player'], width: 0.3, height: 0.3 },
      },
      { type: 'Projectile', props: { speed: 6, range: 9 } },
    ],
  },
  'tiles/platform': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Sprite', props: { width: 3, height: 0.5, color: 0x2a9d8f } },
      { type: 'Solid', props: { width: 3, height: 0.5 } },
    ],
  },
  // A platform you jump up through from below and stand on (ADR 0036):
  // thinner and lighter than the solid one, so it reads as passable.
  'tiles/ledge': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Sprite', props: { width: 3, height: 0.25, color: 0x8ab17d } },
      { type: 'Solid', props: { width: 3, height: 0.25, oneWay: true } },
    ],
  },
  // A ramp rising to the right: a polygon Solid the player walks up and
  // down, drawn in the block color so it joins a block at its top.
  'tiles/ramp': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Sprite', props: { texture: 'waica:ramp', width: 4, height: 2, pixelArt: true } },
      {
        type: 'Solid',
        props: {
          shape: 'polygon',
          width: 4,
          height: 2,
          points: [
            [-0.5, -0.5],
            [0.5, -0.5],
            [0.5, 0.5],
          ],
        },
      },
    ],
  },
  // A solid platform that shuttles four units right and back (issue #315,
  // ADR 0042): it carries the player standing on it and pushes the player
  // out of its way, drawn warm so it reads as something that moves.
  'tiles/shuttle': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Sprite', props: { width: 3, height: 0.5, color: 0xe9c46a } },
      { type: 'Solid', props: { width: 3, height: 0.5 } },
      { type: 'MovingPlatform', props: { path: [[4, 0]], speed: 2, pause: 0.5 } },
    ],
  },
  // A one-way lift that rises four units and comes back down (issue #315):
  // jump up through it, ride it, and hold down while jumping to drop through.
  'tiles/lift': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Sprite', props: { width: 3, height: 0.25, color: 0xf4a261 } },
      { type: 'Solid', props: { width: 3, height: 0.25, oneWay: true } },
      { type: 'MovingPlatform', props: { path: [[0, 4]], speed: 1.5, pause: 1 } },
    ],
  },
  'tiles/block': {
    waicaPrefab: 1,
    type: 'tile',
    components: [
      { type: 'Sprite', props: { width: 2, height: 2, color: 0x264653 } },
      { type: 'Solid', props: { width: 2, height: 2 } },
    ],
  },
  'tiles/decor': {
    waicaPrefab: 1,
    type: 'tile',
    components: [{ type: 'Sprite', props: { width: 1, height: 1, color: 0x8ecae6 } }],
  },
}
