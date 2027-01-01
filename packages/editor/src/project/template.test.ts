import { ARCHETYPE } from '@waica/archetype-platformer'
import { ARCHETYPE as ISO_ARCHETYPE } from '@waica/archetype-isometric'
import { describe, expect, it, vi } from 'vitest'
import enginePackage from '../../../engine/package.json'
import isometricMain from '../../../../examples/isometric/src/main.ts?raw'
import exampleMain from '../../../../examples/platformer/src/main.ts?raw'
import thirdPersonMain from '../../../../examples/third-person/src/main.ts?raw'
import topdownMain from '../../../../examples/topdown/src/main.ts?raw'
import templateMain from '../../template/src/main.ts?raw'
import { projectArtFiles, projectFiles } from './template'

// The golden output is about the shape of a generated project, not about which
// release it pins: the @waica/* range moves with every publish, and the
// dependency test at the bottom is what guards its real value.
function withStableWaicaVersion(files: Record<string, string>): Record<string, string> {
  return {
    ...files,
    'package.json': (files['package.json'] ?? '').replaceAll(
      /("@waica\/[a-z-]+": ")\^\d+\.\d+\.\d+"/g,
      '$1^0.0.0-snapshot"',
    ),
  }
}

describe('the option that draws between two Simulation Steps (issue #469)', () => {
  it.each([
    ['the third-person demo', projectFiles('my-game', 'demo', 'third-person')['src/main.ts'] ?? ''],
    ['a blank third-person project', projectFiles('my-game', 'blank', 'third-person')['src/main.ts'] ?? ''],
    ['the third-person example', thirdPersonMain],
  ])('is on in %s', (_name, main) => {
    expect(main).toMatch(/new Game\(\{\n {4}canvas,[^}]*\n {4}interpolate: true,\n/)
    expect(main).not.toContain('__INTERPOLATE__')
  })

  it.each(['platformer', 'topdown', 'isometric'])('leaves nothing in a %s project', (archetype) => {
    for (const start of ['demo', 'blank'] as const) {
      const main = projectFiles('my-game', start, archetype)['src/main.ts'] ?? ''
      expect(main).toContain(' : undefined,\n    bindings: controls.bindings,\n')
      expect(main).not.toMatch(/interpolate/i)
    }
  })

  it('is on in a third-person project alone when the template has CRLF line ends, as a Windows checkout may', async () => {
    vi.resetModules()
    vi.doMock('../../template/src/main.ts?raw', () => ({ default: templateMain.replaceAll(/\r?\n/g, '\r\n') }))
    try {
      const windows = await import('./template')
      const mainOf = (archetype: string): string => windows.projectFiles('my-game', 'blank', archetype)['src/main.ts'] ?? ''

      expect(mainOf('third-person')).toContain('\n    interpolate: true,\n    bindings: controls.bindings,\r\n')
      expect(mainOf('third-person')).not.toContain('__INTERPOLATE__')
      expect(mainOf('platformer')).toContain(' : undefined,\r\n    bindings: controls.bindings,\r\n')
    } finally {
      vi.doUnmock('../../template/src/main.ts?raw')
    }
  })
})

it.each(['demo', 'blank'] as const)('gives a third-person %s project touch bindings beside its keyboard and gamepad', (start) => {
  const controls = projectFiles('my-game', start, 'third-person')['src/controls.json'] ?? ''
  expect(JSON.parse(controls)).toMatchObject({ bindings: {
    up: ['KeyW', 'ArrowUp', 'Gamepad:LeftStickUp', 'Touch:StickUp'],
    down: ['KeyS', 'ArrowDown', 'Gamepad:LeftStickDown', 'Touch:StickDown'],
    left: ['KeyA', 'ArrowLeft', 'Gamepad:LeftStickLeft', 'Touch:StickLeft'],
    right: ['KeyD', 'ArrowRight', 'Gamepad:LeftStickRight', 'Touch:StickRight'],
    jump: ['Space', 'Gamepad:A', 'Touch:A'],
    attack: ['Mouse:Left', 'KeyJ', 'Gamepad:X', 'Touch:X'],
    dodge: ['KeyC', 'Gamepad:B', 'Touch:B'],
  } })
})

describe('projectFiles', () => {
  it.each(['demo', 'blank'] as const)(
    'matches the pre-refactor golden output for a %s start',
    (start) => {
      expect(withStableWaicaVersion(projectFiles('fixture-name', start))).toMatchSnapshot()
    },
  )

  it.each(['demo', 'blank'] as const)(
    'matches the golden output for a topdown %s start',
    (start) => {
      expect(
        withStableWaicaVersion(projectFiles('fixture-name', start, 'topdown')),
      ).toMatchSnapshot()
    },
  )

  it.each(['demo', 'blank'] as const)(
    'matches the golden output for an isometric %s start',
    (start) => {
      expect(
        withStableWaicaVersion(projectFiles('fixture-name', start, 'isometric')),
      ).toMatchSnapshot()
    },
  )

  it('generates an isometric main.ts importing its package and animation contract', () => {
    const main = projectFiles('my-game', 'demo', 'isometric')['src/main.ts'] ?? ''

    expect(main).toContain("import { ARCHETYPE } from '@waica/archetype-isometric'")
    expect(main).toContain('installDirectionalAnimation(ARCHETYPE.animation ?? null)')
  })

  // ARCHETYPE.music is a "waica:" uri that always resolves to the
  // installed package's own copy — never src/art/, since it never goes
  // through the projectJson uri rewrite scene/prefab props already get.
  // A demo start also copies every ARCHETYPE.art file into src/art/,
  // including the music, so replacing that local file should be what
  // actually changes what plays (this is what the generated main.ts must
  // rewrite to, the same way prefab sound props are already rewritten).
  it("demo start rewrites the archetype music uri to the project's own src/art/ copy", () => {
    const musicArt = ISO_ARCHETYPE.art.find((art) => art.uri === ISO_ARCHETYPE.music)
    if (!musicArt) throw new Error('expected the isometric archetype to declare music art (G8)')

    const main = projectFiles('my-game', 'demo', 'isometric')['src/main.ts'] ?? ''

    expect(main).toContain(`'src/art/${musicArt.file}'`)
    expect(main).not.toContain(`'${ISO_ARCHETYPE.music}'`)
  })

  // A blank start copies no art at all (projectArtFiles('blank') is empty),
  // so there is no local copy to rewrite the music uri to — it must keep
  // resolving through the archetype's own "waica:" uri, exactly as before.
  it('blank start leaves the archetype music uri alone (no art is copied)', () => {
    const musicArt = ISO_ARCHETYPE.art.find((art) => art.uri === ISO_ARCHETYPE.music)
    if (!musicArt) throw new Error('expected the isometric archetype to declare music art (G8)')

    const main = projectFiles('my-game', 'blank', 'isometric')['src/main.ts'] ?? ''

    expect(main).not.toContain(`src/art/${musicArt.file}`)
  })

  it('depends on the isometric package when that archetype is picked', () => {
    const pkg = JSON.parse(projectFiles('diamond-quest', 'demo', 'isometric')['package.json'] ?? '') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies).toEqual({
      '@waica/engine': `^${enginePackage.version}`,
      '@waica/behaviors': `^${enginePackage.version}`,
      '@waica/archetype-isometric': `^${enginePackage.version}`,
    })
  })

  it('generates a topdown main.ts importing its package and the animation contract', () => {
    const main = projectFiles('my-game', 'demo', 'topdown')['src/main.ts'] ?? ''

    expect(main).toContain("import { ARCHETYPE } from '@waica/archetype-topdown'")
    expect(main).toContain('installDirectionalAnimation(ARCHETYPE.animation ?? null)')
  })

  it('depends on the topdown package when that archetype is picked', () => {
    const pkg = JSON.parse(projectFiles('dog-quest', 'demo', 'topdown')['package.json'] ?? '') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies).toEqual({
      '@waica/engine': `^${enginePackage.version}`,
      '@waica/behaviors': `^${enginePackage.version}`,
      '@waica/archetype-topdown': `^${enginePackage.version}`,
    })
  })

  it('stamps the picked archetype id into game.json', () => {
    const files = projectFiles('my-game', 'demo', 'platformer')
    const game = JSON.parse(files['src/game.json'] ?? '') as { archetype?: unknown }

    expect(game.archetype).toBe('platformer')
  })

  it('starts with no bone map in game.json and passes the ones added there to the registry (issue #449)', () => {
    const files = projectFiles('my-game', 'demo', 'third-person')

    expect(JSON.parse(files['src/game.json'] ?? '')).toMatchObject({ boneMaps: {} })
    expect(files['src/main.ts']).toMatch(/const registryBase = \{[^}]*\n {2}boneMaps: settings\.boneMaps,\n/)
  })

  it('generates a main.ts consuming the standard ARCHETYPE export, free of platformer symbols', () => {
    const main = projectFiles('my-game', 'demo', 'platformer')['src/main.ts'] ?? ''

    expect(main).toContain("import { ARCHETYPE } from '@waica/archetype-platformer'")
    expect(main).not.toContain('PLATFORMER_')
    expect(main).not.toContain('__ARCHETYPE_PACKAGE__')
  })

  it('names the saves after the project, as a string literal, and boots from the autosave (issue #300)', () => {
    const main = projectFiles('hero-quest', 'demo', 'third-person')['src/main.ts'] ?? ''

    expect(main).toContain('saves: { namespace: "hero-quest", version: 1 },')
    expect(main).toContain("if (!(await game.saves.load())) game.loadSceneByName('main')")
    expect(main).not.toContain('__SAVE_NAMESPACE__')
  })

  it('substitutes the archetype package token everywhere it appears', () => {
    const files = projectFiles('my-game', 'demo', 'platformer')

    for (const [path, content] of Object.entries(files)) {
      expect(content, `unsubstituted token in ${path}`).not.toContain('__ARCHETYPE_PACKAGE__')
    }
  })

  it.each([
    ['generated project', projectFiles('my-game')['src/main.ts'] ?? ''],
    ['platformer example', exampleMain],
    ['topdown example', topdownMain],
    ['isometric example', isometricMain],
  ])('reports a failed start instead of leaving a floating rejection in the %s (review #4)', (_name, main) => {
    expect(main).toContain("main(canvas).catch((error: unknown) => {")
    expect(main).toContain("console.error('[waica] the game failed to start:', error)")
    expect(main).not.toMatch(/void main\(/)
  })

  it.each([
    ['generated project', projectFiles('my-game')['src/main.ts'] ?? ''],
    ['platformer example', exampleMain],
    ['topdown example', topdownMain],
    ['isometric example', isometricMain],
  ])('awaits game.ready() before the first frame in the %s (ADR 0025)', (_name, main) => {
    const ready = main.indexOf('await game.ready()')
    expect(ready).toBeGreaterThan(-1)
    expect(main.indexOf('game.start()')).toBeGreaterThan(ready)
  })

  it.each([
    ['generated project', projectFiles('my-game')['src/main.ts'] ?? ''],
    ['platformer example', exampleMain],
    ['topdown example', topdownMain],
    ['isometric example', isometricMain],
  ])("loads waica.params.json beside index.html, not from the site's root, in the %s (ADR 0039)", (_name, main) => {
    // itch.io serves a web export from a folder: '/waica.params.json' would 404 there and keep the defaults.
    expect(main).toContain('await game.loadParams(`${import.meta.env.BASE_URL}waica.params.json`)')
    expect(main).not.toContain("'/waica.params.json'")
  })

  it.each([
    ['generated project', projectFiles('my-game')['src/main.ts'] ?? ''],
    ['platformer example', exampleMain],
  ])('loads runtime modules but excludes colocated tests in the %s', (_name, main) => {
    const patterns = [
      ...(main.match(/const projectCode = import\.meta\.glob\(\[([\s\S]*?)\]\)/)?.[1] ?? '').matchAll(
        /'([^']+)'/g,
      ),
    ].map((match) => match[1])

    expect(patterns).toEqual([
      './components/*.ts',
      './roles/*.ts',
      './states/*.ts',
      '!**/*.test.ts',
    ])
  })

  it('materializes prefabs from the manifest contract, not registry defaults', () => {
    const registryPrefabs = ARCHETYPE.registry.prefabs
    ARCHETYPE.registry.prefabs = {}

    try {
      const files = projectFiles('my-game')
      expect(files['src/characters/player.character.json']).toBeDefined()
    } finally {
      ARCHETYPE.registry.prefabs = registryPrefabs
    }
  })

  it('demo start ships the sample level, prefab files and UI files', () => {
    const files = projectFiles('my-game')
    const scene = JSON.parse(files['src/scenes/main.scene.json'] ?? '') as {
      entities: unknown[]
      ui?: string[]
    }
    expect(scene.entities.length).toBeGreaterThan(0)
    expect(scene.ui).toContain('coin-counter')
    expect(files['src/characters/player.character.json']).toBeDefined()
    expect(files['src/ui/coin-counter.html']).toBeDefined()
  })

  // Writing these files is the ONLY way a project gets prefabs and UI pieces —
  // nothing resolves an archetype default behind the editor's back any more,
  // so a scene shipped with a ref but no file spawns a componentless ghost.
  it('demo start writes a file for everything its scene references', () => {
    const files = projectFiles('my-game')
    const scene = JSON.parse(files['src/scenes/main.scene.json'] ?? '') as {
      entities: Array<{ prefab?: string }>
      ui?: string[]
    }
    const refs = [...new Set(scene.entities.map((e) => e.prefab).filter((r) => r != null))]
    expect(refs.length).toBeGreaterThan(0)
    for (const ref of refs) {
      const written = Object.keys(files).find((p) => p.startsWith(`src/${ref}.`))
      expect(written, `no file for ${ref}`).toBeDefined()
    }
    for (const name of scene.ui ?? []) {
      expect(files[`src/ui/${name}.html`], `no file for ui ${name}`).toBeDefined()
    }
  })

  it('materializes explicit player, enemy, and collectible collision categories', () => {
    const files = projectFiles('my-game')
    const expected = {
      'src/characters/player.character.json': ['player', ['*']],
      'src/characters/slime.character.json': ['enemy', ['player']],
      'src/objects/coin.object.json': ['collectible', ['player']],
    } as const
    for (const [path, [layer, collidesWith]] of Object.entries(expected)) {
      const prefab = JSON.parse(files[path] ?? '') as {
        components: Array<{ type: string; props?: Record<string, unknown> }>
      }
      expect(prefab.components.find((component) => component.type === 'Hitbox')?.props, path)
        .toMatchObject({ layer, collidesWith })
    }
  })

  it('demo files reference materialized art paths, never registry URIs', () => {
    const files = projectFiles('my-game')
    expect(files['src/characters/player.character.json']).toContain('src/art/waica-dog.png')
    for (const [path, content] of Object.entries(files)) {
      if (path.endsWith('.json')) expect(content, path).not.toContain('waica:')
    }
  })

  it('blank start ships only the chassis: empty scene, no prefab or UI files', () => {
    const files = projectFiles('my-game', 'blank')
    const scene = JSON.parse(files['src/scenes/main.scene.json'] ?? '') as {
      entities: unknown[]
      camera?: { follow?: string }
    }
    expect(scene.entities).toEqual([])
    // No Player to follow yet; the camera just frames the origin.
    expect(scene.camera?.follow).toBeUndefined()
    const extras = Object.keys(files).filter((p) => /^src\/(characters|objects|tiles|ui)\//.test(p))
    expect(extras).toEqual([])
    for (const path of ['package.json', 'index.html', 'src/main.ts', 'src/controls.json', 'src/stats.json', 'src/game.json']) {
      expect(files[path], path).toBeDefined()
    }
  })

  it('materializes stock art for demo starts only', () => {
    const demo = projectArtFiles('demo')
    expect(Object.keys(demo)).toContain('src/art/waica-dog.png')
    expect(Object.values(demo).every((url) => typeof url === 'string' && url.length > 0)).toBe(true)
    expect(projectArtFiles('blank')).toEqual({})
  })

  it('stamps the project name into package.json in both starts', () => {
    for (const start of ['demo', 'blank'] as const) {
      const pkg = JSON.parse(projectFiles('dog-quest', start)['package.json'] ?? '') as {
        name: string
      }
      expect(pkg.name).toBe('dog-quest')
    }
  })

  // The generated project installs the @waica/* libraries from npm, so the
  // range it asks for has to track what actually gets published — never a
  // number written down in the editor, which silently rots past a release.
  it('depends on the published @waica version, read from the engine', () => {
    const pkg = JSON.parse(projectFiles('dog-quest')['package.json'] ?? '') as {
      dependencies: Record<string, string>
    }
    expect(pkg.dependencies).toEqual({
      '@waica/engine': `^${enginePackage.version}`,
      '@waica/behaviors': `^${enginePackage.version}`,
      '@waica/archetype-platformer': `^${enginePackage.version}`,
    })
  })
})
