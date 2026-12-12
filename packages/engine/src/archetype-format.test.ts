import { describe, expect, it } from 'vitest'
import { ARCHETYPE_FORMAT, archetypeManifestEntry, archetypeManifestProblems, isArchetypePackageName } from './archetype-format.js'
import { Component } from './component.js'

// Issue #303 (ADR 0051): what a package waica does not ship must hold to be an archetype.

class Bobber extends Component {
  static override componentName = 'Bobber'
}

/** The smallest manifest of the format: one prefab its demo spawns, one image, one role. */
function manifest(): Record<string, unknown> {
  return {
    waicaArchetype: ARCHETYPE_FORMAT,
    id: 'gem-garden',
    label: 'Gem garden',
    space: '2d',
    scene: { waicaScene: 3, entities: [{ name: 'Gem', prefab: 'objects/gem' }] },
    blankScene: { waicaScene: 3, entities: [] },
    registry: { components: { Bobber }, ui: { hud: '<p>{{gems}}</p>' } },
    palette: [{ label: 'gem', icon: '💎', category: 'object', make: () => ({ name: 'Gem', prefab: 'objects/gem' }) }],
    prefabs: { 'objects/gem': { waicaPrefab: 1, type: 'object', components: [{ type: 'Bobber' }] } },
    art: [
      { file: 'gem.png', uri: 'waica:gem', kind: 'image' },
      { file: 'sounds/chime.ogg', uri: 'waica:chime', kind: 'sound' },
    ],
    entityIcons: { Bobber: '💎' },
    bindings: { left: ['ArrowLeft'], right: ['ArrowRight'] },
    actionLabels: { left: 'Move left', right: 'Move right' },
    bundle: { roles: { player: { description: 'The one you play.' } } },
    animation: { directions: ['e', 'w'], fallbacks: { w: { dir: 'e', flip: true } }, contract: { required: ['idle'], fallbacks: { walk: 'idle' } } },
    music: 'waica:chime',
  }
}

const problemsWith = (patch: Record<string, unknown>): string[] => archetypeManifestProblems({ ...manifest(), ...patch })

describe('archetypeManifestProblems', () => {
  it('finds nothing wrong in a manifest of the format', () => {
    expect(archetypeManifestProblems(manifest())).toEqual([])
  })

  it('refuses what is not an object at all', () => {
    expect(archetypeManifestProblems(undefined)).toEqual(['the manifest must be an object'])
    expect(archetypeManifestProblems([])).toEqual(['the manifest must be an object'])
  })

  it('names a missing or newer format version', () => {
    expect(problemsWith({ waicaArchetype: undefined })).toEqual(['waicaArchetype must be 1, the format this engine reads (found undefined)'])
    expect(problemsWith({ waicaArchetype: 2 })).toEqual(['waicaArchetype must be 1, the format this engine reads (found 2)'])
  })

  it('needs a kebab-case id, a label and a space of 2d or 3d', () => {
    expect(problemsWith({ id: 'Gem Garden', label: '', space: '2.5d' })).toEqual([
      'id must be lowercase kebab-case',
      'label must be a string',
      'space must be "2d" or "3d"',
      'scene must draw in the manifest\'s space (2.5d)',
      'blankScene must draw in the manifest\'s space (2.5d)',
    ])
  })

  it('needs every scene to draw in the declared space and to spawn only its own prefabs', () => {
    const scene = { waicaScene: 3, render: { space: '3d' }, entities: [{ name: 'Ghost', prefab: 'characters/ghost' }] }
    expect(problemsWith({ scene, extraScenes: { cave: { entities: 'none' } } })).toEqual([
      'scene must draw in the manifest\'s space (2d)',
      'scene.entities[0].prefab must name one of the manifest\'s prefabs',
      'extraScenes.cave must declare waicaScene',
      'extraScenes.cave.entities must be an array',
    ])
  })

})

describe('archetypeManifestProblems: what the manifest holds', () => {
  it('checks prefabs, art rows and music', () => {
    expect(
      problemsWith({
        prefabs: { 'objects/gem': { waicaPrefab: 1, type: 'thing', components: [] } },
        art: [
          { file: '../escape.png', uri: 'waica:x', kind: 'image' },
          { file: 'gem.png', uri: '', kind: 'texture' },
          { file: 'gem.png', uri: 'waica:gem', kind: 'image' },
        ],
        music: 'waica:gem',
      }),
    ).toEqual([
      'prefabs.objects/gem is not valid',
      'art[0].file must be a relative path under assets/',
      'art[1].uri must be a string',
      'art[1].kind must be image, sound or model',
      'art[2].file is listed twice',
      'music must be the uri of one of its sound art rows',
    ])
  })

  // Review of PR #330: these keys become file paths when a Project is created from the manifest.
  it('holds prefab, UI and extra scene keys to paths that stay in src/', () => {
    const blank = { waicaScene: 3, entities: [] }
    const gem = { waicaPrefab: 1, type: 'object', components: [] }
    expect(
      problemsWith({
        scene: blank,
        prefabs: { '../../escape': gem, 'objects/gem': gem, '/abs': gem },
        registry: { components: { Bobber }, ui: { '../hud': '<p></p>', 'menus/pause': '<p></p>', hud: '<p></p>' } },
        extraScenes: { '../cave': blank, 'C:cave': blank, cave: blank },
      }),
    ).toEqual([
      'extraScenes key "../cave" must be a plain file name (it becomes src/scenes/<name>.scene.json)',
      'extraScenes key "C:cave" must be a plain file name (it becomes src/scenes/<name>.scene.json)',
      'prefabs key "../../escape" must be a relative path that stays in src/ (it becomes src/<key>.<type>.json)',
      'prefabs key "/abs" must be a relative path that stays in src/ (it becomes src/<key>.<type>.json)',
      'registry.ui key "../hud" must be a plain file name (it becomes src/ui/<name>.html)',
      'registry.ui key "menus/pause" must be a plain file name (it becomes src/ui/<name>.html)',
    ])
  })

  // Review of PR #330: a uri names one art file, and a component is registered by its own name.
  it('refuses an art uri listed twice and a component registered under another name', () => {
    expect(
      problemsWith({
        art: [
          { file: 'gem.png', uri: 'waica:gem', kind: 'image' },
          { file: 'gem-2.png', uri: 'waica:gem', kind: 'image' },
          { file: 'sounds/chime.ogg', uri: 'waica:chime', kind: 'sound' },
        ],
        registry: { components: { Bob: Bobber } },
      }),
    ).toEqual(['art[1].uri is listed twice', 'registry.components.Bob must be registered under its componentName, "Bobber"'])
  })

  it('needs component classes, palette templates, controls and roles', () => {
    expect(
      problemsWith({
        registry: { components: { Bobber: { componentName: 'Bobber' } } },
        palette: [{ label: 'gem', icon: '💎', category: 'object' }],
        bindings: { left: 'ArrowLeft' },
        actionLabels: [],
        bundle: { roles: { player: {} } },
      }),
    ).toEqual([
      'registry.components.Bobber is not valid',
      'palette[0] must have a label, an icon, a category and make()',
      'bindings.left is not valid',
      'actionLabels must be an object',
      'bundle.roles.player is not valid',
    ])
  })

})

describe('archetypeManifestProblems: the animation contract', () => {
  it('checks the animation contract only when there is one', () => {
    expect(problemsWith({ animation: undefined })).toEqual([])
    expect(problemsWith({ animation: { directions: 'e', contract: { required: [1], fallbacks: {} } } })).toEqual([
      'animation.directions must be a list of facings',
      'animation.contract.required must be a list of clip names',
    ])
  })
})

// Review of PR #330: the editor and the MCP read the one file this names.
describe('archetypeManifestEntry', () => {
  const entryOf = (manifest: unknown): string | null => archetypeManifestEntry({ name: 'waica-archetype-arena', exports: { './manifest': manifest } })

  it('reads a path, or the import condition, else the default one', () => {
    expect(entryOf('./manifest.js')).toBe('manifest.js')
    expect(entryOf({ types: './manifest.d.ts', default: './manifest.js' })).toBe('manifest.js')
    expect(entryOf({ default: './default.js', import: './import.js' })).toBe('import.js')
    expect(entryOf({ import: { types: './m.d.ts', default: './dist/manifest.js' } })).toBe('dist/manifest.js')
  })

  it('reads no other condition, and no path that leaves the package', () => {
    expect(entryOf({ browser: './browser.js' })).toBeNull()
    expect(entryOf({ require: './manifest.cjs' })).toBeNull()
    expect(entryOf('./../outside.js')).toBeNull()
    expect(entryOf('manifest.js')).toBeNull()
    expect(archetypeManifestEntry({ exports: { '.': './index.js' } })).toBeNull()
    expect(archetypeManifestEntry('not a package.json')).toBeNull()
  })
})

describe('isArchetypePackageName', () => {
  it('takes plain and scoped npm names', () => {
    expect(['waica-archetype-arena', '@someone/waica-archetype-shmup', 'a.b_c~d'].every(isArchetypePackageName)).toBe(true)
  })

  it('refuses names that could reach outside node_modules or that npm refuses', () => {
    const refused = ['', '../escape', '@scope/../x', '@scope/', 'Upper', 'a/b', '.hidden', '@/x', 'with space', 'x'.repeat(215)]
    expect(refused.filter(isArchetypePackageName)).toEqual([])
  })
})
