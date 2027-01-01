import { expect, it } from 'vitest'
import { CHARACTER_ROLE, ENEMY_ROLE, MovingPlatform } from '@waica/behaviors'
import { authoringDefaults, isPerspectiveCameraJson, Ragdoll, type ArchetypeManifest, type SceneJson } from '@waica/engine'
import { defined } from '../../engine/src/test-support'
import { ARCHETYPE } from './index'
import { ARCHETYPE as NODE_ARCHETYPE, THIRD_PERSON_ENTITY_ICONS } from './manifest'
import { THIRD_PERSON_ART } from './art'
import { THIRD_PERSON_BUNDLE } from './bundle'
import { THIRD_PERSON_ACTION_LABELS, THIRD_PERSON_BINDINGS } from './controls'
import { THIRD_PERSON_PREFABS } from './prefabs'
import { THIRD_PERSON_ART_URLS, THIRD_PERSON_PALETTE, THIRD_PERSON_REGISTRY } from './registry'
import { THIRD_PERSON_REGISTRY_DATA } from './registry-data'
import { THIRD_PERSON_BLANK_SCENE, THIRD_PERSON_SCENE } from './scene-default'

// Issue #181 CA-23: the manifest.

it('folds every public third-person piece into ARCHETYPE, Node-safe without the art urls (CA-23)', () => {
  expect(ARCHETYPE).toEqual({
    waicaArchetype: 1,
    id: 'third-person',
    label: 'Third person',
    space: '3d',
    scene: THIRD_PERSON_SCENE,
    blankScene: THIRD_PERSON_BLANK_SCENE,
    registry: THIRD_PERSON_REGISTRY,
    palette: THIRD_PERSON_PALETTE,
    prefabs: THIRD_PERSON_PREFABS,
    art: THIRD_PERSON_ART,
    entityIcons: THIRD_PERSON_ENTITY_ICONS,
    bindings: THIRD_PERSON_BINDINGS,
    actionLabels: THIRD_PERSON_ACTION_LABELS,
    bundle: THIRD_PERSON_BUNDLE,
    artUrls: THIRD_PERSON_ART_URLS,
  })
  expect(NODE_ARCHETYPE.registry).toBe(THIRD_PERSON_REGISTRY_DATA)
  expect('artUrls' in NODE_ARCHETYPE).toBe(false)
  const manifest: ArchetypeManifest = NODE_ARCHETYPE
  expect(manifest.id).toBe('third-person')
})

it('bundles the player as the character role and the skeletons as the enemy role (CA-23)', () => {
  expect(THIRD_PERSON_BUNDLE.roles).toEqual({ player: CHARACTER_ROLE, enemy: ENEMY_ROLE })
})

it('binds G-17’s controls and labels every Action (CA-23)', () => {
  expect(THIRD_PERSON_BINDINGS).toMatchObject({
    up: ['KeyW', 'ArrowUp', 'Gamepad:LeftStickUp', 'Touch:StickUp'],
    down: ['KeyS', 'ArrowDown', 'Gamepad:LeftStickDown', 'Touch:StickDown'],
    left: ['KeyA', 'ArrowLeft', 'Gamepad:LeftStickLeft', 'Touch:StickLeft'],
    right: ['KeyD', 'ArrowRight', 'Gamepad:LeftStickRight', 'Touch:StickRight'],
    jump: ['Space', 'Gamepad:A', 'Touch:A'],
    attack: ['Mouse:Left', 'KeyJ', 'Gamepad:X', 'Touch:X'],
    run: ['ShiftLeft', 'ShiftRight', 'Gamepad:LB'],
    dodge: ['KeyC', 'Gamepad:B', 'Touch:B'],
    look_left: ['KeyQ', 'Gamepad:RightStickLeft'],
    look_right: ['KeyE', 'Gamepad:RightStickRight'],
  })
  expect(Object.keys(THIRD_PERSON_ACTION_LABELS).sort()).toEqual(Object.keys(THIRD_PERSON_BINDINGS).sort())
})

it('declares every scene 3D, with Rapier gravity and an orbit camera that follows the Player (CA-23)', () => {
  for (const scene of [THIRD_PERSON_SCENE, THIRD_PERSON_BLANK_SCENE] satisfies SceneJson[]) {
    expect(scene.render?.space).toBe('3d')
    expect(scene.simulation?.gravity).toEqual([0, -9.81, 0])
    expect(isPerspectiveCameraJson(scene.camera)).toBe(true)
    expect(scene.camera?.follow).toBe('Player')
    expect(scene.entities.some((entity) => entity.name === 'Player' && entity.prefab === 'characters/player')).toBe(true)
  }
})

it('registers the SpotLight next to the PointLight, with its own entity icon (issue #204 CA-4)', () => {
  const names = Object.keys(THIRD_PERSON_REGISTRY_DATA.components)
  expect(names.indexOf('SpotLight')).toBe(names.indexOf('PointLight') + 1)
  expect(THIRD_PERSON_ENTITY_ICONS).toMatchObject({ PointLight: '🔥', SpotLight: '🔦' })
})

it('registers MovingPlatform with the shared authoring defaults', () => {
  expect(THIRD_PERSON_REGISTRY_DATA.components.MovingPlatform).toBe(MovingPlatform)
  expect(authoringDefaults(MovingPlatform)).toEqual({ path: [[4, 0]], speed: 2, pause: 0, loop: false })
})

it('registers Ragdoll without adding it to the stock character', () => {
  expect(THIRD_PERSON_REGISTRY_DATA.components.Ragdoll).toBe(Ragdoll)
  const player = defined(THIRD_PERSON_PREFABS['characters/player'])
  expect(player.components?.some(({ type }) => type === 'Ragdoll')).toBe(false)
})

it('registers the 3D particle emitter with the engine defaults, and not the 2D one (issue #440)', () => {
  const { ParticleEmitter3D, ParticleEmitter } = THIRD_PERSON_REGISTRY_DATA.components
  expect(authoringDefaults(defined(ParticleEmitter3D))).toEqual({
    rate: 0, emitting: true, lifetime: 1,
    positionSpread: [0, 0, 0], velocity: [0, 0, 0], velocitySpread: [0, 0, 0], gravity: [0, 0, 0],
    space: 'world', seed: 1, capacity: 256, overflow: 'recycle-oldest', destroyMode: 'clear',
    width: 1, height: 1, startScale: 1, endScale: 1,
    startColor: 0xffffff, endColor: 0xffffff, startAlpha: 1, endAlpha: 0,
    texture: '', intensity: 1, blend: 'normal',
  })
  expect(ParticleEmitter).toBeUndefined()
})
