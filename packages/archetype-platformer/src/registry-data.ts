import {
  AnimatedSprite,
  Animator,
  Collider,
  DynamicBody,
  Hitbox,
  Light,
  Model,
  PointLight,
  ParticleEmitter,
  ParticleEmitter3D,
  RigidBody,
  Solid,
  SpotLight,
  Sprite,
  StateMachine,
  Sun,
  Tilemap,
  type EntityTemplate,
  type SceneRegistry,
} from '@waica/engine'
import {
  CharacterMotor,
  Chaser,
  Collectible,
  Door,
  DustPuffs,
  Hazard,
  Health,
  Lifetime,
  MovingPlatform,
  OutOfBounds,
  Patrol,
  PlatformerMotor,
  Projectile,
  Respawnable,
  SceneTransition,
  Shooter,
  Spawner,
} from '@waica/behaviors'
import { PLATFORMER_ART } from './art.js'
import { PLATFORMER_PREFABS } from './prefabs.js'
import { PLATFORMER_UI } from './ui.js'

const PACKAGE_ASSETS: Readonly<Record<string, string>> = Object.fromEntries(
  PLATFORMER_ART.map((art) => [art.uri, `assets/${art.file}`]),
)

/** Asset-import-free registry. Browser URL resolution is layered on separately. */
export const PLATFORMER_REGISTRY_DATA: SceneRegistry = {
  components: {
    Sprite,
    AnimatedSprite,
    ParticleEmitter,
    Light,
    Model,
    Sun,
    PointLight,
    SpotLight,
    ParticleEmitter3D,
    Collider,
    RigidBody,
    CharacterMotor,
    Animator,
    // A tiled level, with one-way tiles to jump up through (ADR 0008, ADR 0059).
    Tilemap,
    Solid,
    Hitbox,
    DynamicBody,
    StateMachine,
    PlatformerMotor,
    DustPuffs,
    Collectible,
    Door,
    Patrol,
    Chaser,
    Hazard,
    Health,
    Respawnable,
    OutOfBounds,
    Lifetime,
    Projectile,
    Shooter,
    SceneTransition,
    Spawner,
    MovingPlatform,
  },
  resolveAsset: (uri) => PACKAGE_ASSETS[uri] ?? uri,
  prefabs: PLATFORMER_PREFABS,
  ui: PLATFORMER_UI,
}

const PALETTE_ICONS: Record<string, string> = {
  player: '🐕',
  slime: '👾',
  coin: '🪙',
  turret: '🎯',
  cannonball: '💣',
  platform: '▬',
  ledge: '═',
  ramp: '◢',
  shuttle: '⇆',
  lift: '⇅',
  block: '■',
  decor: '▢',
}

/** The editor palette: pieces you can drag into the viewport, one per prefab. */
export const PLATFORMER_PALETTE: EntityTemplate[] = Object.entries(PLATFORMER_PREFABS).map(
  ([key, prefab]) => {
    const base = key.slice(key.indexOf('/') + 1)
    return {
      label: base,
      icon: PALETTE_ICONS[base] ?? '▣',
      category: prefab.type,
      make: () => ({ name: base.charAt(0).toUpperCase() + base.slice(1), prefab: key }),
    }
  },
)
