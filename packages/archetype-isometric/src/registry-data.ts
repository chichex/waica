import {
  AnimatedSprite,
  Animator,
  Collider,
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
  ClickToMove,
  Collectible,
  DamagePuff,
  Dialogue,
  Door,
  Hazard,
  Health,
  Interactable,
  IsoMotor,
  Lifetime,
  MeleeAttack,
  Patrol,
  Projectile,
  Respawnable,
  SceneTransition,
  Shooter,
  Spawner,
  SwingSparks,
} from '@waica/behaviors'
import { ISOMETRIC_ART } from './art.js'
import { ISOMETRIC_PREFABS } from './prefabs.js'
import { ISOMETRIC_UI } from './ui.js'

const PACKAGE_ASSETS: Readonly<Record<string, string>> = Object.fromEntries(
  ISOMETRIC_ART.map((art) => [art.uri, `assets/${art.file}`]),
)

export const ISOMETRIC_REGISTRY_DATA: SceneRegistry = {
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
    Tilemap,
    Solid,
    Hitbox,
    StateMachine,
    IsoMotor,
    MeleeAttack,
    SwingSparks,
    DamagePuff,
    Interactable,
    // A conversation on an Interactable (issue #201).
    Dialogue,
    Collectible,
    Door,
    Patrol,
    Chaser,
    Hazard,
    Health,
    Respawnable,
    Lifetime,
    Projectile,
    Shooter,
    ClickToMove,
    SceneTransition,
    Spawner,
  },
  resolveAsset: (uri) => PACKAGE_ASSETS[uri] ?? uri,
  prefabs: ISOMETRIC_PREFABS,
  ui: ISOMETRIC_UI,
}

const PALETTE_ICONS: Record<string, string> = {
  player: '🧭',
  villager: '🧑‍🌾',
  orc: '👹',
  crate: '📦',
  tree: '🌳',
  rock: '🪨',
  wind: '🌬️',
  'hurt-smoke': '💨',
  'cave-dust': '✨',
  torch: '🔥',
  wall: '🧱',
  ground: '💎',
}

export const ISOMETRIC_PALETTE: EntityTemplate[] = Object.entries(ISOMETRIC_PREFABS).map(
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
