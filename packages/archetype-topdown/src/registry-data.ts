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
  Dialogue,
  Door,
  DustTrail,
  Hazard,
  Health,
  Interactable,
  Lifetime,
  Patrol,
  Projectile,
  Respawnable,
  SceneTransition,
  Shooter,
  Spawner,
  TopDownMotor,
} from '@waica/behaviors'
import { TOPDOWN_ART } from './art.js'
import { TOPDOWN_PREFABS } from './prefabs.js'
import { TOPDOWN_UI } from './ui.js'

const PACKAGE_ASSETS: Readonly<Record<string, string>> = Object.fromEntries(
  TOPDOWN_ART.map((art) => [art.uri, `assets/${art.file}`]),
)

/**
 * Asset-import-free registry. Browser URL resolution is layered on
 * separately. No DynamicBody or OutOfBounds: gravity physics and kill
 * heights have no meaning seen from above.
 */
export const TOPDOWN_REGISTRY_DATA: SceneRegistry = {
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
    TopDownMotor,
    DustTrail,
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
    // Opt-in: not on the topdown player prefab by default (CA-9), but
    // registered so the editor's component picker can add it.
    ClickToMove,
    SceneTransition,
    Spawner,
  },
  resolveAsset: (uri) => PACKAGE_ASSETS[uri] ?? uri,
  prefabs: TOPDOWN_PREFABS,
  ui: TOPDOWN_UI,
}

const PALETTE_ICONS: Record<string, string> = {
  player: '🧒',
  villager: '🧑‍🌾',
  blob: '👾',
  'blob-pool': '🫧',
  potion: '🧪',
  key: '🔑',
  gate: '🚪',
  meadow: '▩',
  grass: '🌿',
  path: '🟫',
  water: '🌊',
  fence: '🚧',
  tree: '🌳',
}

/** The editor palette: pieces you can drag into the viewport, one per prefab. */
export const TOPDOWN_PALETTE: EntityTemplate[] = Object.entries(TOPDOWN_PREFABS).map(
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
