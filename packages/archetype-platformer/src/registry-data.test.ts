import { describe, expect, it } from 'vitest'
import { authoringDefaults } from '@waica/engine'
import { HEALTH_UI } from '@waica/behaviors'
import { PLATFORMER_REGISTRY_DATA } from './registry-data.js'
import { defined } from '../../engine/src/test-support'

const RECTANGLE_TRIANGLE = [[-0.5, -0.5], [0.5, -0.5], [0, 0.5]]

/** Hand-written expected authoring surface per registry component — issue #21 CA-2. */
const EXPECTED_DEFAULTS: Record<string, Record<string, unknown>> = {
  // Issue #78 CA-4: every archetype registers the Light.
  Light: {
    radius: 4,
    color: 0xffffff,
    intensity: 1,
    bands: 0,
    softness: 0,
    castShadows: true,
    offsetX: 0,
    offsetY: 0,
  },
  // Issue #154 CA-10: every archetype registers the 3D components; validation keeps them out of 2D scenes.
  Model: { src: '', shape: 'box', color: 0xffffff, size: 1, copies: '', lighter: [], drawDistance: 0, wind: 0, windSpeed: 0.5, windMaterials: [], castShadows: true, receiveShadows: true, matte: false },
  Sun: {
    direction: [-1, -2, -1], color: 0xffffff, intensity: 1, castShadows: true,
    shadowMapSize: null, shadowMaxDistance: null, shadowBias: null, shadowNormalBias: null, shadowRadius: null,
  },
  PointLight: {
    castShadows: true,
    shadowMapSize: null, shadowMaxDistance: null, shadowBias: null, shadowNormalBias: null, shadowRadius: null,
    color: 0xffffff,
    intensity: 1,
    distance: 0,
    decay: 2,
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
  },
  // Issue #204 CA-4: every archetype registers the SpotLight next to the PointLight.
  SpotLight: {
    castShadows: true,
    shadowMapSize: null, shadowMaxDistance: null, shadowBias: null, shadowNormalBias: null, shadowRadius: null,
    color: 0xffffff,
    intensity: 1,
    distance: 0,
    decay: 2,
    angle: 30,
    penumbra: 0.2,
    direction: [0, -1, 0],
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
  },
  // Issue #159 CA-18: every archetype registers the 3D physics components; validation keeps them out of 2D scenes.
  Collider: {
    shape: 'box',
    size: [1, 1, 1],
    radius: 0.5,
    height: 1.8,
    offset: [0, 0, 0],
    shapes: [],
    sensor: false,
    layer: 'default',
    collidesWith: ['*'],
    passesThrough: [],
    friction: 0.5,
    restitution: 0,
    enabled: true,
  },
  RigidBody: {
    type: 'dynamic',
    mass: 1,
    gravityScale: 1,
    linearDamping: 0,
    angularDamping: 0,
    lockRotations: false,
    velocity: [0, 0, 0],
    stepHeight: 0.3,
    maxSlope: 45,
    snapDistance: 0.2,
    hingeEnabled: false,
    hingeType: 'hinge',
    hingePivot: [0, 0, 0],
    hingeAxis: [0, 1, 0],
    hingeLimits: false,
    hingeMinAngle: -110,
    hingeMaxAngle: 110,
    hingeReturn: false,
    hingeReturnAngle: 0,
    hingeStiffness: 20,
    hingeDamping: 8,
  },
  // Issue #159 CA-20: every archetype registers the 3D character motor too.
  CharacterMotor: {
    speed: 6,
    jumpSpeed: 6,
    leftAction: 'left',
    rightAction: 'right',
    forwardAction: 'up',
    backAction: 'down',
    jumpAction: 'jump',
    // Issue #166 CA-14: the motor turns toward its walk.
    turnSpeed: 540,
    // Issue #181 CA-12 to CA-15: camera-relative walking, run, roll and the attack Action.
    relativeTo: 'world',
    runAction: 'run',
    runSpeed: 10,
    dodgeAction: 'dodge',
    dodgeSpeed: 10,
    dodgeDuration: 0.5,
    dodgeCooldown: 0.8,
    attackAction: 'attack',
  },
  // Issue #166 CA-10: every archetype registers the Animator, the 3D Clip Target.
  Animator: { initialClip: '', fade: 0.15, clips: {}, blends: {}, layers: {}, animationFiles: [], rootBone: '' },
  ParticleEmitter: {
    rate: 0, emitting: true, lifetime: 1, space: 'world', seed: 1, capacity: 256, overflow: 'recycle-oldest', destroyMode: 'clear',
    positionSpread: [0, 0], velocity: [0, 0], velocitySpread: [0, 0], gravity: [0, 0],
    width: 1, height: 1, startScale: 1, endScale: 1, startColor: 0xffffff, endColor: 0xffffff, startAlpha: 1, endAlpha: 0,
    texture: '', pixelArt: false, blend: 'normal', layer: 0,
    // Issue #78 CA-10.
    emissive: false,
  },
  // Issue #440: every archetype registers the 3D emitter, which has none of what only 2D draws.
  ParticleEmitter3D: {
    rate: 0, emitting: true, lifetime: 1, space: 'world', seed: 1, capacity: 256, overflow: 'recycle-oldest', destroyMode: 'clear',
    positionSpread: [0, 0, 0], velocity: [0, 0, 0], velocitySpread: [0, 0, 0], gravity: [0, 0, 0],
    width: 1, height: 1, startScale: 1, endScale: 1, startColor: 0xffffff, endColor: 0xffffff, startAlpha: 1, endAlpha: 0,
    texture: '', intensity: 1, blend: 'normal',
  },
  Sprite: {
    texture: '',
    pixelArt: false,
    width: 1,
    height: 1,
    color: 0xffffff,
    offsetX: 0,
    offsetY: 0,
    anchorX: 0.5,
    anchorY: 0.5,
    layer: 0,
    // Issue #78 CA-10.
    emissive: false,
    shape: 'rectangle',
  },
  AnimatedSprite: {
    texture: '',
    cols: 1,
    rows: 1,
    gridOffsetX: 0,
    gridOffsetY: 0,
    spacingX: 0,
    spacingY: 0,
    cellWidth: 0,
    cellHeight: 0,
    cells: [],
    extraSheets: [],
    pixelArt: true,
    clips: {},
    width: 1,
    height: 1,
    offsetX: 0,
    offsetY: 0,
    anchorX: 0.5,
    anchorY: 0.5,
    layer: 0,
    // Issue #78 CA-10.
    emissive: false,
  },
  // Issue #342: a tiled level paints its jump-through ledges.
  Tilemap: {
    texture: '', color: 0xffffff, cols: 1, rows: 1, gridOffsetX: 0, gridOffsetY: 0, spacingX: 0, spacingY: 0,
    cellWidth: 0, cellHeight: 0, pixelArt: true, mapWidth: 1, mapHeight: 1, cellSize: 1, cells: [],
    solidTiles: [], oneWayTiles: [], layer: 0, tallTiles: [], tallLayer: 0,
  },
  Solid: {
    shape: 'rectangle',
    width: 1,
    height: 1,
    offsetX: 0,
    offsetY: 0,
    // Issue #286.
    oneWay: false,
    points: RECTANGLE_TRIANGLE,
  },
  Hitbox: {
    layer: 'default',
    collidesWith: ['*'],
    shape: 'rectangle',
    width: 1,
    height: 1,
    offsetX: 0,
    offsetY: 0,
    points: RECTANGLE_TRIANGLE,
  },
  DynamicBody: {
    vx: 0,
    vy: 0,
    shape: 'rectangle',
    width: 1,
    height: 1,
    offsetX: 0,
    offsetY: 0,
    points: RECTANGLE_TRIANGLE,
  },
  StateMachine: {
    role: '',
    initial: '',
    states: {},
  },
  PlatformerMotor: {
    moveSpeed: 9,
    acceleration: 60,
    deceleration: 80,
    jumpVelocity: 14,
    gravity: 42,
    maxFallSpeed: 22,
    coyoteTime: 0.1,
    jumpBuffer: 0.12,
    jumpCutStrength: 2.5,
    runThreshold: 0.5,
    // Issue #286.
    maxSlope: 45,
    squashStretch: true,
    hitboxWidth: 0.9,
    hitboxHeight: 0.95,
  },
  Collectible: {
    value: 1,
    stat: 'points',
    heal: 0,
    remember: false,
    autosave: false,
  },
  Door: {
    trigger: 'touch',
    key: '',
    cost: 1,
    consume: true,
    reach: 0.25,
    openStat: '',
    openSound: '',
    lockedSound: '',
  },
  Patrol: { axis: 'horizontal', distance: 3, speed: 2, multiFloor: false, avoidMovers: false },
  Chaser: {
    mode: 'walker',
    range: 6,
    speed: 3,
    gravity: 42,
    multiFloor: false,
    avoidMovers: false,
  },
  Hazard: {
    stompable: true,
    bounce: 10,
    stompDamage: 1,
    contactDamage: 1,
  },
  Health: {
    max: 3,
    invulnerability: 0,
    stat: '',
    hurtSound: '',
    damageNumber: '',
    healthBar: '',
  },
  // Nothing authorable left: the remembered spawn is transient, and the
  // kill height moved out to OutOfBounds.
  Respawnable: {},
  OutOfBounds: {
    minY: -12,
  },
  Lifetime: {
    seconds: 1,
  },
  Projectile: {
    speed: 12,
    damage: 1,
    range: 12,
    hitSound: '',
  },
  Shooter: {
    projectile: '',
    action: '',
    aim: 'facing',
    range: 8,
    cooldown: 0.5,
    muzzle: 0.6,
    shotSound: '',
  },
  DustPuffs: { jumpCount: 5, landCount: 12 },
  SceneTransition: { scene: '', trigger: 'overlap', fadeSeconds: 0, fadeColor: 'black', autosave: false },
  Spawner: { prefab: '', interval: 3, max: 3, total: 0, range: 0, offset: [0, 0, 0], spawnSound: '' },
  // Issue #315.
  MovingPlatform: { path: [[4, 0]], speed: 2, pause: 0, loop: false },
}

describe('PLATFORMER_REGISTRY_DATA ui', () => {
  it('ships the coin counter and the stock Health pieces (issue #72, CA-18)', () => {
    expect(Object.keys(PLATFORMER_REGISTRY_DATA.ui ?? {}).sort()).toEqual([
      'coin-counter',
      'damage-number',
      'health-bar',
    ])
    for (const piece of ['damage-number', 'health-bar']) {
      expect(PLATFORMER_REGISTRY_DATA.ui?.[piece], piece).toBe(HEALTH_UI[piece])
    }
  })
})

describe('PLATFORMER_REGISTRY_DATA authoring defaults', () => {
  it('covers exactly the 34 registered components', () => {
    expect(Object.keys(PLATFORMER_REGISTRY_DATA.components).sort()).toEqual(Object.keys(EXPECTED_DEFAULTS).sort())
  })

  it.each(Object.entries(EXPECTED_DEFAULTS))('%s reports only its authorable defaults', (name, expected) => {
    const Class = defined(PLATFORMER_REGISTRY_DATA.components[name])
    expect(authoringDefaults(Class)).toEqual(expected)
  })
})
