import type { SceneSpace } from './scene-space.js'

/**
 * The Archetype Manifest format this engine reads (ADR 0051): a manifest
 * declares it as `waicaArchetype`, as a scene declares `waicaScene`. A
 * package waica does not ship is checked against it before its archetype is
 * used; a later format that cannot be read the same way gets a new number.
 */
export const ARCHETYPE_FORMAT = 1

/** What one archetype package name may be: npm's rules for a new package name, scoped or not. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/

/** True when `name` is a package name a Project may name as its archetype package: lowercase, at most 214 characters, `@scope/name` or `name`. */
export function isArchetypePackageName(name: string): boolean {
  return name.length <= 214 && PACKAGE_NAME.test(name)
}

/** An archetype id: lowercase kebab-case, as the shipped ones are (`third-person`). */
const ARCHETYPE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const ART_KINDS: ReadonlySet<string> = new Set(['image', 'sound', 'model'])
const PREFAB_TYPES: ReadonlySet<string> = new Set(['character', 'object', 'tile'])

type Fields = Record<string, unknown>

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isText)
}

/** What a manifest key that becomes a file path must be, and the sentence saying so. */
interface KeyRule {
  ok: (key: string) => boolean
  says: string
}

/** Collects one problem per broken rule, each naming where it is (`art[2].kind`). */
class Problems {
  readonly list: string[] = []

  check(ok: boolean, where: string, rule: string): boolean {
    if (!ok) this.list.push(`${where} ${rule}`)
    return ok
  }

  /** Each key of `value` (when an object) held to `rule`: a key a Project's file path is made of. */
  keys(value: unknown, where: string, rule: KeyRule): void {
    if (!isRecord(value)) return
    for (const key of Object.keys(value)) this.check(rule.ok(key), `${where} key ${JSON.stringify(key)}`, rule.says)
  }

  /** Each value of `value` (an object) checked by `each`; false, with a problem, when it is no object. */
  record(value: unknown, where: string, each: (entry: unknown, at: string) => boolean): void {
    if (!this.check(isRecord(value), where, 'must be an object')) return
    for (const [key, entry] of Object.entries(value as Fields)) {
      this.check(each(entry, `${where}.${key}`), `${where}.${key}`, 'is not valid')
    }
  }
}

/** The space a scene draws in: its `render.space`, `2d` when it declares none. */
function sceneSpace(scene: Fields): unknown {
  const render = isRecord(scene.render) ? scene.render : {}
  return render.space ?? '2d'
}

/** A scene object, its entities, the prefabs they spawn and its space. */
/** What every scene of a manifest is checked against, and where its problems go. */
interface SceneContext {
  problems: Problems
  space: unknown
  prefabs: Fields
}

function checkScene(scene: unknown, where: string, { problems, ...context }: SceneContext): void {
  if (!problems.check(isRecord(scene), where, 'must be a scene object')) return
  const json = scene as Fields
  problems.check(typeof json.waicaScene === 'number', where, 'must declare waicaScene')
  if (!problems.check(Array.isArray(json.entities), `${where}.entities`, 'must be an array')) return
  problems.check(sceneSpace(json) === context.space, where, `must draw in the manifest's space (${String(context.space)})`)
  for (const [index, entity] of (json.entities as unknown[]).entries()) {
    const prefab = isRecord(entity) ? entity.prefab : undefined
    if (prefab === undefined) continue
    problems.check(isText(prefab) && Object.hasOwn(context.prefabs, prefab), `${where}.entities[${index}].prefab`, 'must name one of the manifest\'s prefabs')
  }
}

function isPrefab(value: unknown): boolean {
  return isRecord(value) && value.waicaPrefab === 1 && PREFAB_TYPES.has(String(value.type)) && Array.isArray(value.components)
}

/**
 * A relative, `/`-separated path that cannot leave the folder it is joined
 * to: no empty, `.` or `..` segment (so no leading `/`), no `\`, `:` or NUL.
 * An art file is one under assets/, a prefab key one under a Project's src/.
 */
function isContainedPath(value: unknown): boolean {
  return isText(value) && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !/[\\:\0]/.test(part))
}

/** One segment of such a path: a UI or scene key, which names one file. */
function isFileName(value: string): boolean {
  return isContainedPath(value) && !value.includes('/')
}

const PREFAB_KEY: KeyRule = { ok: isContainedPath, says: 'must be a relative path that stays in src/ (it becomes src/<key>.<type>.json)' }
const UI_KEY: KeyRule = { ok: isFileName, says: 'must be a plain file name (it becomes src/ui/<name>.html)' }
const SCENE_KEY: KeyRule = { ok: isFileName, says: 'must be a plain file name (it becomes src/scenes/<name>.scene.json)' }

/** The path an `exports` entry names: itself when a string, else its `import` or `default` condition's. */
function exportTarget(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (!isRecord(value)) return null
  return exportTarget(value.import) ?? exportTarget(value.default)
}

/**
 * The file an archetype package's package.json names as its `./manifest`
 * export, relative to the package root (ADR 0051): a `./` path, or the one
 * its `import` condition (else its `default` one) names. The editor and the
 * MCP both load this file, so they cannot read different ones; `browser`,
 * `node` and `require` conditions are not read. Null when there is none, or
 * when it would leave the package.
 */
export function archetypeManifestEntry(packageJson: unknown): string | null {
  const exports = isRecord(packageJson) ? packageJson.exports : undefined
  const target = isRecord(exports) ? exportTarget(exports['./manifest']) : null
  if (!target?.startsWith('./')) return null
  const entry = target.slice(2)
  return isContainedPath(entry) ? entry : null
}

function checkArt(problems: Problems, art: unknown): Set<string> {
  const sounds = new Set<string>()
  if (!problems.check(Array.isArray(art), 'art', 'must be an array')) return sounds
  const files = new Set<string>()
  const uris = new Set<string>()
  for (const [index, row] of (art as unknown[]).entries()) {
    const where = `art[${index}]`
    if (!problems.check(isRecord(row), where, 'must be an object')) continue
    const { file, uri, kind } = row as Fields
    problems.check(isContainedPath(file), `${where}.file`, 'must be a relative path under assets/')
    problems.check(isText(uri), `${where}.uri`, 'must be a string')
    problems.check(ART_KINDS.has(String(kind)), `${where}.kind`, 'must be image, sound or model')
    problems.check(!files.has(String(file)), `${where}.file`, 'is listed twice')
    files.add(String(file))
    problems.check(!uris.has(String(uri)), `${where}.uri`, 'is listed twice')
    uris.add(String(uri))
    if (kind === 'sound' && isText(uri)) sounds.add(uri)
  }
  return sounds
}

function isClass(value: unknown): boolean {
  return typeof value === 'function' && isText((value as { componentName?: unknown }).componentName)
}

/** Each component class registered under its own componentName, the type its prefabs and saved scenes name it by. */
function checkComponentNames(problems: Problems, components: unknown): void {
  for (const [key, value] of Object.entries(isRecord(components) ? components : {})) {
    const name = isClass(value) ? (value as { componentName: string }).componentName : key
    problems.check(name === key, `registry.components.${key}`, `must be registered under its componentName, ${JSON.stringify(name)}`)
  }
}

function checkRegistry(problems: Problems, registry: unknown): void {
  if (!problems.check(isRecord(registry), 'registry', 'must be an object')) return
  const { components, ui } = registry as Fields
  problems.record(components, 'registry.components', isClass)
  checkComponentNames(problems, components)
  if (ui === undefined) return
  problems.record(ui, 'registry.ui', (html) => typeof html === 'string')
  problems.keys(ui, 'registry.ui', UI_KEY)
}

function isTemplate(value: unknown): boolean {
  return isRecord(value) && isText(value.label) && typeof value.icon === 'string' && PREFAB_TYPES.has(String(value.category)) && typeof value.make === 'function'
}

function checkPalette(problems: Problems, palette: unknown): void {
  if (!problems.check(Array.isArray(palette), 'palette', 'must be an array')) return
  for (const [index, template] of (palette as unknown[]).entries()) {
    problems.check(isTemplate(template), `palette[${index}]`, 'must have a label, an icon, a category and make()')
  }
}

function checkAnimation(problems: Problems, animation: unknown): void {
  if (animation === undefined) return
  if (!problems.check(isRecord(animation), 'animation', 'must be an object')) return
  const { directions, fallbacks, contract } = animation as Fields
  problems.check(isTextList(directions), 'animation.directions', 'must be a list of facings')
  if (fallbacks !== undefined) problems.record(fallbacks, 'animation.fallbacks', (entry) => isRecord(entry) && isText(entry.dir))
  if (!problems.check(isRecord(contract), 'animation.contract', 'must be an object')) return
  const { required, fallbacks: clipFallbacks } = contract as Fields
  problems.check(isTextList(required), 'animation.contract.required', 'must be a list of clip names')
  problems.record(clipFallbacks, 'animation.contract.fallbacks', isText)
}

function checkIdentity(problems: Problems, manifest: Fields): void {
  problems.check(manifest.waicaArchetype === ARCHETYPE_FORMAT, 'waicaArchetype', `must be ${ARCHETYPE_FORMAT}, the format this engine reads (found ${JSON.stringify(manifest.waicaArchetype)})`)
  problems.check(isText(manifest.id) && ARCHETYPE_ID.test(manifest.id), 'id', 'must be lowercase kebab-case')
  problems.check(isText(manifest.label), 'label', 'must be a string')
  problems.check(manifest.space === '2d' || manifest.space === '3d', 'space', 'must be "2d" or "3d"')
}

function checkScenes(problems: Problems, manifest: Fields): void {
  const prefabs = isRecord(manifest.prefabs) ? manifest.prefabs : {}
  const context = { problems, space: manifest.space as SceneSpace, prefabs }
  checkScene(manifest.scene, 'scene', context)
  checkScene(manifest.blankScene, 'blankScene', context)
  if (manifest.extraScenes === undefined) return
  problems.record(manifest.extraScenes, 'extraScenes', () => true)
  problems.keys(manifest.extraScenes, 'extraScenes', SCENE_KEY)
  for (const [name, scene] of Object.entries(isRecord(manifest.extraScenes) ? manifest.extraScenes : {})) {
    checkScene(scene, `extraScenes.${name}`, context)
  }
}

function checkControls(problems: Problems, manifest: Fields): void {
  problems.record(manifest.bindings, 'bindings', isTextList)
  problems.record(manifest.actionLabels, 'actionLabels', isText)
  problems.record(manifest.entityIcons, 'entityIcons', (icon) => typeof icon === 'string')
}

function checkBundle(problems: Problems, bundle: unknown): void {
  if (!problems.check(isRecord(bundle), 'bundle', 'must be an object')) return
  problems.record((bundle as Fields).roles, 'bundle.roles', (role) => isRecord(role) && typeof role.description === 'string')
}

/**
 * Why `value` is not an Archetype Manifest of the format this engine reads
 * (ADR 0051), one line per broken rule; empty when it is one. It checks the
 * shape a consumer relies on without running anything: the format version,
 * an id, a label and a space every scene draws in, scenes whose prefabs
 * exist, prefabs, art rows (a file under `assets/`, a uri and a kind, none
 * listed twice), keys that become a Project's paths (prefabs, UI pieces,
 * extra scenes) and stay in its src/, registry component classes under
 * their componentName, palette templates, controls, the role bundle,
 * the animation contract when there is one, and music that is one of its
 * sounds. Whether each art file exists is the loader's to check.
 */
export function archetypeManifestProblems(value: unknown): string[] {
  const problems = new Problems()
  if (!problems.check(isRecord(value), 'the manifest', 'must be an object')) return problems.list
  const manifest = value as Fields
  checkIdentity(problems, manifest)
  checkScenes(problems, manifest)
  problems.record(manifest.prefabs, 'prefabs', isPrefab)
  problems.keys(manifest.prefabs, 'prefabs', PREFAB_KEY)
  const sounds = checkArt(problems, manifest.art)
  checkRegistry(problems, manifest.registry)
  checkPalette(problems, manifest.palette)
  checkControls(problems, manifest)
  checkBundle(problems, manifest.bundle)
  checkAnimation(problems, manifest.animation)
  if (manifest.music !== undefined) problems.check(isText(manifest.music) && sounds.has(manifest.music), 'music', 'must be the uri of one of its sound art rows')
  return problems.list
}
