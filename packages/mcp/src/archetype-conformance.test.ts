import { access } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { archetypeManifestProblems, COMPONENT_SPACES, componentSpaceOf, directionGaps, isPlayableClip, type BrowserArchetypeManifest } from '@waica/engine'
import { ARCHETYPE as PLATFORMER } from '../../archetype-platformer/src/index.js'
import { ARCHETYPE as TOPDOWN } from '../../archetype-topdown/src/index.js'
import { ARCHETYPE as ISOMETRIC } from '../../archetype-isometric/src/index.js'
import { ARCHETYPE as THIRD_PERSON } from '../../archetype-third-person/src/index.js'
import { ARCHETYPE as ARENA } from '../../../templates/archetype/index.js'
import { archetypePackageName } from '../../editor/src/project/archetype.js'
import { knownArchetype } from './known-archetypes.js'
import { defined } from '../../engine/src/test-support.js'

/**
 * Portable conformance suite: the coherence rules every archetype package
 * must satisfy, run against each shipped manifest and against the template
 * a third-party package starts from (templates/archetype, issue #303). An
 * archetype joins by adding one entry here; only a shipped one has a
 * KNOWN_ARCHETYPES row and the `@waica/archetype-*` name.
 */
const SHIPPED: BrowserArchetypeManifest[] = [PLATFORMER, TOPDOWN, ISOMETRIC, THIRD_PERSON]
// The template's .d.ts names @waica/engine, which nothing installs beside it: its type reads as any here.
const MANIFESTS: BrowserArchetypeManifest[] = [...SHIPPED, ARENA as BrowserArchetypeManifest]

/** Where an archetype's art files sit: its workspace package's assets/, or the template's. */
function assetsDirectory(id: string): URL {
  const known = knownArchetype(id)
  return new URL(known ? `../../${known.directory}/assets/` : '../../../templates/archetype/assets/', import.meta.url)
}

/** A scene's space, `'2d'` when it declares none. */
const sceneSpace = (scene: BrowserArchetypeManifest['scene']): string => scene.render?.space ?? '2d'

/** Every scene an archetype ships: its demo, its blank and its extra scenes. */
function scenesOf(archetype: BrowserArchetypeManifest): BrowserArchetypeManifest['scene'][] {
  return [archetype.scene, archetype.blankScene, ...Object.values(archetype.extraScenes ?? {})]
}

/** Every component an archetype's scenes and prefabs name, with where it is named. */
function componentUses(archetype: BrowserArchetypeManifest): Array<[string, string]> {
  const inScenes = scenesOf(archetype).flatMap((scene) =>
    scene.entities.flatMap((entity) => (entity.components ?? []).map((component): [string, string] => [entity.name, component.type])),
  )
  const inPrefabs = Object.entries(archetype.prefabs).flatMap(([ref, prefab]) =>
    prefab.components.map((component): [string, string] => [ref, component.type]),
  )
  return [...inScenes, ...inPrefabs]
}

interface StateMachineProps {
  role?: string
  initial?: string
  states?: Record<string, { clip?: string; transitions?: Array<{ on: string; to: string }> }>
}

interface AnimatedSpriteProps {
  texture?: string
  clips?: Record<string, unknown>
}

describe.each(MANIFESTS.map((manifest) => [manifest.id, manifest] as const))(
  'archetype conformance: %s',
  (id, archetype) => {
    it('registers every component its prefabs name in its own registry', () => {
      const registered = new Set(Object.keys(archetype.registry.components))
      for (const [ref, prefab] of Object.entries(archetype.prefabs)) {
        for (const component of prefab.components) {
          expect(registered.has(component.type), `${ref} → ${component.type}`).toBe(true)
        }
      }
    })

    it('is a manifest of format 1, in the space its scenes draw in (issue #303)', () => {
      expect(archetypeManifestProblems(archetype)).toEqual([])
      expect(archetype.space).toBe(sceneSpace(archetype.scene))
    })

    it('registers the 3D components and keeps the other space’s out of its own scenes and prefabs (issue #154 CA-10, issue #181 CA-23)', () => {
      const spaceOf = (name: string): string | undefined => {
        const Class = archetype.registry.components[name]
        return Class && componentSpaceOf(Class)
      }
      // The shipped archetypes register the 3D components; a third-party one registers what it uses.
      const threeD = SHIPPED.includes(archetype) ? ['Model', 'Sun', 'PointLight', 'SpotLight', 'ParticleEmitter3D'] : []
      for (const name of threeD) expect(spaceOf(name), name).toBe('3d')
      // A 2D archetype keeps 3D components out; a 3D one (the third-person) keeps 2D ones out.
      const space = sceneSpace(archetype.scene)
      const other = space === '3d' ? '2d' : '3d'
      for (const scene of scenesOf(archetype)) expect(sceneSpace(scene), 'every scene of an archetype shares its space').toBe(space)
      for (const [where, type] of componentUses(archetype)) expect(spaceOf(type), `${where}: ${type}`).not.toBe(other)
    })

    it('gives every registered component a space marker in the union, or none (issue #159 CA-5)', () => {
      for (const [name, Class] of Object.entries(archetype.registry.components)) {
        expect([...COMPONENT_SPACES, undefined], name).toContain(Class.space)
      }
    })

    it('resolves every scene prefab ref and ui piece', () => {
      const scenes: ReadonlyArray<readonly [string, typeof archetype.scene]> = [
        ['scene', archetype.scene],
        ['blankScene', archetype.blankScene],
        ...Object.entries(archetype.extraScenes ?? {}).map(
          ([name, scene]) => [`extraScenes.${name}`, scene] as const,
        ),
      ]
      for (const [label, scene] of scenes) {
        for (const entity of scene.entities) {
          if (!entity.prefab) continue
          expect(archetype.prefabs[entity.prefab], `${label}: ${entity.name}`).toBeDefined()
        }
        for (const piece of scene.ui ?? []) {
          expect(archetype.registry.ui?.[piece], `${label} ui: ${piece}`).toBeDefined()
        }
      }
    })

    it('labels every action it binds, with at least one key each', () => {
      const actions = Object.keys(archetype.bindings)
      expect(actions.length).toBeGreaterThan(0)
      for (const action of actions) {
        expect(defined(archetype.bindings[action]).length, action).toBeGreaterThan(0)
        expect(archetype.actionLabels[action], action).toBeTruthy()
      }
      expect(Object.keys(archetype.actionLabels).sort()).toEqual(actions.sort())
    })

    it('backs every StateMachine clip with sprite clips, directional contract aware', () => {
      for (const [ref, prefab] of Object.entries(archetype.prefabs)) {
        const machine = prefab.components.find((c) => c.type === 'StateMachine')
        const sprite = prefab.components.find((c) => c.type === 'AnimatedSprite')
        if (!machine || !sprite) continue
        const { states = {} } = (machine.props ?? {}) as StateMachineProps
        const clips = Object.keys(((sprite.props ?? {}) as AnimatedSpriteProps).clips ?? {})
        for (const [state, definition] of Object.entries(states)) {
          for (const edge of definition.transitions ?? []) {
            expect(states[edge.to], `${ref}: ${state} --${edge.on}--> ${edge.to}`).toBeDefined()
          }
          if (state === '*') continue
          const clip = definition.clip ?? state
          expect(isPlayableClip(clips, clip, archetype.animation), `${ref}: state "${state}" needs a playable clip "${clip}"`).toBe(true)
          // Issue #202: a clip drawn for some facings is drawn for every facing the contract draws.
          const gaps = archetype.animation ? directionGaps(archetype.animation, clips, clip).map((gap) => gap.clip) : []
          expect(gaps, `${ref}: state "${state}" leaves facings out`).toEqual([])
        }
      }
    })

    it('derives a coherent palette: one piece per prefab, matching categories', () => {
      expect(archetype.palette).toHaveLength(Object.keys(archetype.prefabs).length)
      for (const template of archetype.palette) {
        const made = template.make()
        expect(made.prefab, template.label).toBeTruthy()
        const prefab = archetype.prefabs[defined(made.prefab)]
        expect(prefab, template.label).toBeDefined()
        expect(template.category, template.label).toBe(defined(prefab).type)
        expect(template.icon, template.label).toBeTruthy()
      }
    })

    it('icons only components its registry knows', () => {
      for (const component of Object.keys(archetype.entityIcons)) {
        expect(archetype.registry.components[component], component).toBeDefined()
      }
    })

    it('bundles every role its prefabs ask for', () => {
      for (const [ref, prefab] of Object.entries(archetype.prefabs)) {
        const machine = prefab.components.find((c) => c.type === 'StateMachine')
        if (!machine) continue
        const { role } = (machine.props ?? {}) as StateMachineProps
        if (!role) continue
        expect(archetype.bundle.roles[role], `${ref} role "${role}"`).toBeDefined()
      }
    })

    it('registers every driver its bundled roles name', () => {
      for (const [role, definition] of Object.entries(archetype.bundle.roles)) {
        if (!definition.driver) continue
        expect(
          archetype.registry.components[definition.driver],
          `${role} driver "${definition.driver}"`,
        ).toBeDefined()
      }
    })

    it('ships a real asset file for every art row', async () => {
      for (const art of archetype.art) {
        const file = fileURLToPath(new URL(art.file, assetsDirectory(id)))
        await expect(access(file), art.file).resolves.toBeUndefined()
        expect(archetype.artUrls[art.file], art.file).toBeTruthy()
      }
    })

    it.runIf(SHIPPED.includes(archetype))('follows the package-name convention the tooling relies on', () => {
      const known = knownArchetype(id)
      expect(known, `${id} must have a KNOWN_ARCHETYPES row`).toBeDefined()
      expect(archetypePackageName(id)).toBe(defined(known).packageName)
    })
  },
)
