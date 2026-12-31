import {
  collectModuleComponents,
  Game,
  installArchetype,
  installDirectionalAnimation,
  mergeRegistryComponents,
  type PrefabJson,
  type SceneJson,
} from '@waica/engine'
import { ARCHETYPE } from '__ARCHETYPE_PACKAGE__'
import controls from './controls.json'
import stats from './stats.json'
import settings from './game.json'

// Your project's scenes (src/scenes/*.scene.json). One live scene at a
// time (ADR 0011): the catalog lets a SceneTransition or a role ask for
// another by name — game.loadSceneByName('cave').
const sceneFiles = import.meta.glob<SceneJson>('./scenes/*.scene.json', {
  eager: true,
  import: 'default',
})
const scenes: Record<string, SceneJson> = {}
for (const [path, scene] of Object.entries(sceneFiles)) {
  // './scenes/cave.scene.json' -> 'cave'
  scenes[path.slice('./scenes/'.length, -'.scene.json'.length)] = scene
}

// Your components, roles and state code extend the installed archetype
// baseline when main() imports them.
const projectCode = import.meta.glob([
  './components/*.ts',
  './roles/*.ts',
  './states/*.ts',
  '!**/*.test.ts',
])

// Your prefabs ARE these files (saved by the editor, or hand-edited — they're
// just JSON). Nothing else: delete one and the game stops knowing about it.
const prefabFiles = import.meta.glob<PrefabJson>(
  ['./characters/*.character.json', './objects/*.object.json', './tiles/*.tile.json'],
  { eager: true, import: 'default' },
)
const prefabs: Record<string, PrefabJson> = {}
for (const [path, prefab] of Object.entries(prefabFiles)) {
  // './characters/slime.character.json' -> 'characters/slime'
  prefabs[path.slice(2, path.indexOf('.', 2))] = prefab
}

// UI pieces are plain HTML (src/ui/*.html): presentation only — markup,
// styles and {{stat}} bindings. Code toggles them via game.ui.
const uiFiles = import.meta.glob<string>('./ui/*.html', {
  eager: true,
  query: '?raw',
  import: 'default',
})
const ui: Record<string, string> = {}
for (const [path, html] of Object.entries(uiFiles)) {
  // './ui/coin-counter.html' -> 'coin-counter'
  ui[path.slice('./ui/'.length, -'.html'.length)] = html
}

// Your art (src/art/, subfolders included): texture props store the project path
// ('src/art/hero.png'); this map turns each into a served, build-safe URL.
const artFiles = import.meta.glob<string>('./art/**/*', {
  eager: true,
  query: '?url',
  import: 'default',
})
const artUrls: Record<string, string> = {}
for (const [path, url] of Object.entries(artFiles)) {
  // './art/hero.png' -> 'src/art/hero.png'
  artUrls[`src/${path.slice(2)}`] = url
}

const registryBase = {
  ...ARCHETYPE.registry,
  // Keep these two: the spread above carries the archetype's own catalogs,
  // and these replace them with yours. Drop one and the game starts
  // resolving pieces that are nowhere in src/.
  prefabs,
  ui,
  // Which bone is which, for animation files made for another skeleton: an
  // Animator's animationFiles names these maps of src/game.json.
  boneMaps: settings.boneMaps,
  resolveAsset: (uri: string) =>
    artUrls[uri] ?? ARCHETYPE.registry.resolveAsset?.(uri) ?? uri,
}

const canvas = document.querySelector<HTMLCanvasElement>('#game')
if (!canvas) throw new Error('missing <canvas id="game">')

// One game per page (guards against module re-runs).
if (canvas.dataset.waica) {
  location.reload()
} else {
  canvas.dataset.waica = 'mounted'
  main(canvas).catch((error: unknown) => {
    console.error('[waica] the game failed to start:', error)
  })
}

async function main(canvas: HTMLCanvasElement): Promise<void> {
  installArchetype(ARCHETYPE.bundle)
  // installArchetype resets the directional registry, so the contract goes
  // right after it (archetypes without one install null — a no-op).
  installDirectionalAnimation(ARCHETYPE.animation ?? null)
  const projectModules = await Promise.all(Object.values(projectCode).map((load) => load()))
  const registry = mergeRegistryComponents(
    registryBase,
    collectModuleComponents(projectModules as Array<Record<string, unknown>>),
  )

  // Controls, stats and game settings come from src/*.json (the editor's
  // Project views). The camera (start framing, zoom, follow) lives in the scene.
  const game = new Game({
    canvas,
    background: 0x1a1a2e,
    resolution: settings.resolution.mode === 'fixed' ? settings.resolution : undefined,
    __INTERPOLATE__,
    bindings: controls.bindings,
    stats: stats.stats,
    // Saves (ADR 0037): the namespace keeps this game's saves apart from
    // other games on the same site. Bump the version when an update changes
    // what a save holds, with a migration from the one before it, e.g.
    // migrations: { 1: (save) => ({ ...save, data: { ...save.data, keys: [] } }) }
    saves: { namespace: __SAVE_NAMESPACE__, version: 1 },
  })

  // Persisted parameter overrides (public/waica.params.json) beat the defaults.
  // BASE_URL finds the file beside index.html wherever the build is served
  // from, a folder on itch.io included (`waica export web`, ADR 0039).
  await game.loadParams(`${import.meta.env.BASE_URL}waica.params.json`)

  // Your scenes: edit them with the Waica editor or by hand — they're just
  // JSON. Boots where the autosave left off (a Checkpoint, pickup or scene
  // transition that saves writes it), or on "main" without one; a scene's
  // "ui" list mounts the UI pieces it starts with (the coin counter). To
  // start over, delete the autosave: `await game.saves.delete('auto')`, or
  // the `waica-save:<namespace>:auto` key in the browser's local storage.
  game.registerSceneCatalog({ scenes, registry })
  if (!(await game.saves.load())) game.loadSceneByName('main')
  // Assets Ready (ADR 0019): the scene above spawned synchronously and its
  // textures are still arriving; wait for them before the first frame so
  // nothing pops in. A failed image is recorded, not thrown: this never
  // rejects.
  await game.assets.ready()

  // Some archetypes ship a looping music bed (see ARCHETYPE.music); this is
  // where the host asks for it, if it has one — session-scoped so a Scene
  // Transition never stops or restarts it. A demo start sets the override
  // below to this project's own src/art/ copy of that file, the same way
  // scene and prefab sound props are already rewritten (create-project.ts
  // / template.ts) — replacing that file is what actually changes the
  // music then. A blank start copies no art at all, so it leaves the
  // override unset and falls back to the archetype's own "waica:" uri,
  // same as an archetype with no music at all (nothing plays: no warning,
  // no fetch). game.audio resolves either kind of uri itself through the
  // registered scene catalog above, so no manual resolveAsset step is
  // needed here.
  const musicOverride: string | undefined = __MUSIC_URI__
  const musicUri = musicOverride ?? ARCHETYPE.music
  if (musicUri) {
    game.audio.play(musicUri, { channel: 'music', loop: true, scope: 'session' })
  }

  // The renderer initializes asynchronously (ADR 0025): WebGPU when the
  // browser offers it, otherwise WebGL2. A frame before it draws nothing, so
  // the first one waits; it rejects, naming both, when neither works.
  await game.ready()
  game.start()
}
