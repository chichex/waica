import type { ArchetypeManifest } from '@waica/engine'
import { ISOMETRIC_ANIMATION } from './animation.js'
import { ISOMETRIC_ART } from './art.js'
import { ISOMETRIC_BUNDLE } from './bundle.js'
import { ISOMETRIC_ACTION_LABELS, ISOMETRIC_BINDINGS } from './controls.js'
import { ISOMETRIC_PREFABS } from './prefabs.js'
import { ISOMETRIC_PALETTE, ISOMETRIC_REGISTRY_DATA } from './registry-data.js'
import { ISOMETRIC_BLANK_SCENE, ISOMETRIC_CAVE_SCENE, ISOMETRIC_SCENE } from './scene-default.js'
import { ISOMETRIC_DUNGEON_SCENE } from './dungeon.js'

export const ISOMETRIC_ENTITY_ICONS: Readonly<Record<string, string>> = {
  IsoMotor: '🧭',
  Tilemap: '💎',
  MeleeAttack: '⚔️',
  Interactable: '💬',
  Collectible: '📦',
  Hazard: '👹',
  SceneTransition: '🚪',
}

export const ARCHETYPE = {
  waicaArchetype: 1,
  id: 'isometric',
  space: '2d',
  label: 'Isometric',
  scene: ISOMETRIC_SCENE,
  extraScenes: { cave: ISOMETRIC_CAVE_SCENE, dungeon: ISOMETRIC_DUNGEON_SCENE },
  blankScene: ISOMETRIC_BLANK_SCENE,
  registry: ISOMETRIC_REGISTRY_DATA,
  palette: ISOMETRIC_PALETTE,
  prefabs: ISOMETRIC_PREFABS,
  art: ISOMETRIC_ART,
  entityIcons: ISOMETRIC_ENTITY_ICONS,
  bindings: ISOMETRIC_BINDINGS,
  actionLabels: ISOMETRIC_ACTION_LABELS,
  bundle: ISOMETRIC_BUNDLE,
  animation: ISOMETRIC_ANIMATION,
  // G8: the archetype's own looping music bed. The generic project
  // template (and examples/isometric/src/main.ts) start it if present.
  music: 'waica:iso-town-theme',
} satisfies ArchetypeManifest
