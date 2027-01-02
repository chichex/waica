import { describe, expect, it } from 'vitest'
import type { SceneComponentJson } from '@waica/engine'
import { resolveArchetype } from '../project/archetype'
import { componentDefaults, componentKeys } from './Inspector'

/**
 * Golden captured from main before list-components-authoring-defaults touched
 * any defaults logic (issue #21). For each platformer registry component,
 * with no props set, this is the exact row set componentKeys +
 * componentDefaults resolve to today. Must stay byte-identical afterwards —
 * see CA-5 of the list-components authoring defaults spec in issue #21's body.
 * Issue #22 added Health and OutOfBounds and emptied Respawnable. The
 * isometric foundations spec intentionally adds anchorX/anchorY to both
 * appearance components; every other pre-existing row remains untouched.
 * The archetype particle effects added DustPuffs, a new row. Issue #78
 * added the Light component and an `emissive` row to the three drawables.
 * Issue #154 added the 3D components Model, Sun and PointLight; issue #159
 * the physics components Collider and RigidBody; issue #166 the Animator.
 * Issue #203 adds shadow flags and nullable scene-inherited light overrides.
 * Issue #204 adds the SpotLight. Issue #201 adds Door and Collectible's
 * `heal` row. Issue #315 adds MovingPlatform. Issue #342 adds the Tilemap.
 * Issue #440 adds ParticleEmitter3D.
 * Issue #441 adds the Animator's `animationFiles` row.
 * Issue #453 adds ParticleEmitter3D's `intensity` row.
 * Issue #487 adds the Model's `lighter` and `drawDistance` rows.
 * Issue #490 adds the Model's `wind`, `windSpeed` and `windMaterials` rows.
 * Issue #498 adds the Model's ground fields, which have no default (0 here)
 * and a row only on a Model that names a `heightmap`.
 * Issue #515 adds `groundMaterials`, a group written in the scene file: it has
 * no default either and never a row.
 */
const GOLDEN: Record<string, Record<string, unknown>> = {
  ParticleEmitter: {
    rate: 0,
    emitting: true,
    lifetime: 1,
    positionSpread: [0, 0],
    velocity: [0, 0],
    velocitySpread: [0, 0],
    gravity: [0, 0],
    space: 'world',
    seed: 1,
    capacity: 256,
    overflow: 'recycle-oldest',
    destroyMode: 'clear',
    width: 1,
    height: 1,
    startScale: 1,
    endScale: 1,
    startColor: 0xffffff,
    endColor: 0xffffff,
    startAlpha: 1,
    endAlpha: 0,
    texture: '',
    pixelArt: false,
    blend: 'normal',
    layer: 0,
    emissive: false,
  },
  ParticleEmitter3D: {
    rate: 0,
    emitting: true,
    lifetime: 1,
    positionSpread: [0, 0, 0],
    velocity: [0, 0, 0],
    velocitySpread: [0, 0, 0],
    gravity: [0, 0, 0],
    space: 'world',
    seed: 1,
    capacity: 256,
    overflow: 'recycle-oldest',
    destroyMode: 'clear',
    width: 1,
    height: 1,
    startScale: 1,
    endScale: 1,
    startColor: 0xffffff,
    endColor: 0xffffff,
    startAlpha: 1,
    endAlpha: 0,
    texture: '',
    intensity: 1,
    blend: 'normal',
  },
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
  Model: {
    src: '', shape: 'box', color: 0xffffff, size: 1, lighter: [], drawDistance: 0, wind: 0, windSpeed: 0.5, windMaterials: [], castShadows: true, receiveShadows: true, matte: false,
    heightmap: 0, width: 0, length: 0, maxHeight: 0, texture: 0, texturePeriod: 0, groundMaterials: 0,
  },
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
    hingeTarget: 0, // No default: the optional-text row shows this as blank.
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
  // Issue #166 CA-11: the Animator's params reach the inspector through the generic rows.
  // Issue #499 adds `rootBone`, drawn by its own selector of the Model's bones.
  Animator: { initialClip: '', fade: 0.15, animationFiles: [], rootBone: '' },
  Sprite: { offsetX: 0, offsetY: 0, anchorX: 0.5, anchorY: 0.5, layer: 0, emissive: false, texture: '' },
  // Issue #290 declares `texture` so validate_project checks it; the appearance section still draws it as its picker.
  AnimatedSprite: { offsetX: 0, offsetY: 0, anchorX: 0.5, anchorY: 0.5, layer: 0, emissive: false, texture: '' },
  // Issue #286: a one-way Solid stops only a body coming down onto it.
  Solid: { offsetX: 0, offsetY: 0, oneWay: false },
  Hitbox: { layer: 'default', collidesWith: ['*'], offsetX: 0, offsetY: 0 },
  DynamicBody: {
    vx: 0,
    vy: 0,
    shape: 'rectangle',
    width: 1,
    height: 1,
    offsetX: 0,
    offsetY: 0,
    points: [
      [-0.5, -0.5],
      [0.5, -0.5],
      [0, 0.5],
    ],
  },
  StateMachine: { role: '' },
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
    // Issue #286: the steepest slope it walks, in degrees.
    maxSlope: 45,
    squashStretch: true,
  },
  Collectible: { value: 1, stat: 'points', heal: 0, remember: false, autosave: false },
  Door: { trigger: 'touch', key: '', cost: 1, consume: true, reach: 0.25, openStat: '', openSound: '', lockedSound: '' },
  // Issue #535: the drop and jump limits are optional; the Inspector shows an unset one as 0, which plans none.
  Patrol: { axis: 'horizontal', distance: 3, speed: 2, multiFloor: false, avoidMovers: false, dropHeight: 0, jumpHeight: 0, jumpDistance: 0 },
  Chaser: { mode: 'walker', range: 6, speed: 3, gravity: 42, multiFloor: false, avoidMovers: false, dropHeight: 0, jumpHeight: 0, jumpDistance: 0 },
  Hazard: { stompable: true, bounce: 10, stompDamage: 1, contactDamage: 1 },
  Health: { max: 3, invulnerability: 0, stat: '', hurtSound: '', damageNumber: '', healthBar: '' },
  Respawnable: {},
  OutOfBounds: { minY: -12 },
  Lifetime: { seconds: 1 },
  DustPuffs: { jumpCount: 5, landCount: 12 },
  Projectile: { speed: 12, damage: 1, range: 12, hitSound: '' },
  Shooter: { projectile: '', action: '', aim: 'facing', range: 8, cooldown: 0.5, muzzle: 0.6, shotSound: '' },
  SceneTransition: { scene: '', trigger: 'overlap', fadeSeconds: 0, fadeColor: 'black', autosave: false },
  Spawner: { prefab: '', interval: 3, max: 3, total: 0, range: 0, offset: [0, 0, 0], spawnSound: '' },
  MovingPlatform: { path: [[4, 0]], speed: 2, pause: 0, loop: false },
  Tilemap: { texture: '', color: 0xffffff, cols: 1, rows: 1, mapWidth: 1, mapHeight: 1, cellSize: 1, layer: 0, tallLayer: 0 },
}

describe('Inspector component rows (golden, behavior preservation)', () => {
  const archetype = resolveArchetype('platformer')

  it('lists exactly the 34 platformer registry components in the golden', () => {
    expect(Object.keys(archetype.registry.components).sort()).toEqual(
      Object.keys(GOLDEN).sort(),
    )
  })

  it.each(Object.keys(GOLDEN))('%s renders its declared golden rows', (type) => {
    const comp: SceneComponentJson = { type, props: {} }
    const keys = componentKeys(comp, archetype)
    const defaults = componentDefaults(comp, archetype)
    const resolved = Object.fromEntries(
      keys.map((key) => [key, (comp.props ?? {})[key] ?? (defaults[key] === undefined ? 0 : defaults[key])]),
    )
    expect(resolved).toEqual(GOLDEN[type])
  })
})
