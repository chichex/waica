import path from 'node:path'
import { gltfSceneJoints, unsupportedGltfExtensions, type ArchetypeArt, type ParamSpec, type SceneComponentJson } from '@waica/engine'
import { projectModelTracks } from './animation-files-validation.js'
import { projectModelClips, type ArchetypeModels } from './animator-validation.js'
import { artGlobHint, projectArtFiles, type ProjectArtFiles } from './art-files.js'
import { projectModelBones } from './bone-map-validation.js'
import { objectRecord } from './component-metadata.js'
import { MODEL_FILE_RE, readModelDocument } from './glb-document.js'
import { projectSoundRefs } from './param-reference-resolution.js'
import { listOf, projectModelRootMotion } from './root-motion-validation.js'
import { projectModelNodes } from './scene-nesting-validation.js'
import { projectTextureRefs } from './texture-reference-validation.js'
import { add, type ValidationContext } from './validation-context.js'

const modelsAmong = (files: ProjectArtFiles): string[] => files.bundled.filter((file) => MODEL_FILE_RE.test(file))

/**
 * Every uri a `kind: 'model'` param (Model.src) may validly name (issue #154
 * CA-15): the archetype's own declared model art by its registry uri, plus
 * every `.glb` / `.gltf` file the project's build bundles from src/art/ by its
 * "src/art/<path>" path. Like sounds, not `public/`, and subfolders only when
 * src/main.ts globs them (ADR 0049).
 */
export async function projectModelRefs(
  projectPath: string,
  art: readonly ArchetypeArt[],
): Promise<ReadonlySet<string>> {
  return modelRefsOf(art, modelsAmong(await projectArtFiles(projectPath)))
}

function modelRefsOf(art: readonly ArchetypeArt[], modelFiles: readonly string[]): ReadonlySet<string> {
  const refs = new Set(art.filter((entry) => entry.kind === 'model').map((entry) => entry.uri))
  for (const file of modelFiles) refs.add(`src/art/${file}`)
  return refs
}

/**
 * The glTF document of each model file the project bundles from src/art/, by
 * its `src/art/<path>` path, and of the archetype's own models, by their
 * `waica:` uri, read from its package's assets/: each file read once, for the
 * extensions it requires, its clips and what they move, its node names and its
 * root bone. All of it is JSON, which a compressed file does not compress, so
 * nothing here decodes one. A file that cannot be read is absent.
 */
async function projectModelDocuments(
  projectPath: string,
  modelFiles: readonly string[],
  archetype: ArchetypeModels,
): Promise<ReadonlyMap<string, Record<string, unknown>>> {
  const documents = new Map<string, Record<string, unknown>>()
  const read = async (key: string, file: string): Promise<void> => {
    const document = await readModelDocument(file)
    if (document) documents.set(key, document)
  }
  for (const file of modelFiles) await read(`src/art/${file}`, path.join(projectPath, 'src/art', file))
  for (const art of archetype.art.filter((entry) => entry.kind === 'model')) await read(art.uri, path.join(archetype.root, 'assets', art.file))
  return documents
}

/**
 * The sound, texture and model uris a project's reference params may validly
 * name, and the clips its model files and the archetype's own models hold
 * (one listing of src/art for all of them).
 */
export async function projectArtRefs(
  projectPath: string,
  archetype: ArchetypeModels,
): Promise<Pick<ValidationContext, 'artFiles' | 'soundRefs' | 'textureRefs' | 'modelRefs' | 'modelUnsupportedExtensions' | 'modelClips' | 'modelNodes' | 'modelBones' | 'modelJoints' | 'modelRootMotion' | 'modelTracks'>> {
  const { art } = archetype
  const files = await projectArtFiles(projectPath)
  const modelFiles = modelsAmong(files)
  const documents = await projectModelDocuments(projectPath, modelFiles, archetype)
  const modelRootMotion = projectModelRootMotion(documents)
  return {
    artFiles: files,
    soundRefs: await projectSoundRefs(projectPath, art, files),
    textureRefs: await projectTextureRefs(projectPath, art, files),
    modelRefs: modelRefsOf(art, modelFiles),
    modelUnsupportedExtensions: new Map([...documents].map(([key, document]) => [key, unsupportedGltfExtensions(document)])),
    modelClips: projectModelClips(documents),
    modelNodes: projectModelNodes(documents),
    modelBones: projectModelBones(documents),
    modelJoints: new Map([...documents].map(([key, document]) => [key, gltfSceneJoints(document)])),
    modelRootMotion,
    modelTracks: projectModelTracks(modelRootMotion),
  }
}

/** The fields of a `list` param's items; none for any other. */
const itemFields = ({ kind, item }: ParamSpec): [string, ParamSpec][] => (kind === 'list' ? Object.entries(item?.params ?? {}) : [])

/** Whether a param may name a model: a `model`, a `models` or a `list` with such a field in its items. */
export function namesModels(spec: ParamSpec): boolean {
  return spec.kind === 'model' || spec.kind === 'models' || itemFields(spec).some(([, field]) => namesModels(field))
}

/** What a param names as models: its value for a `model`, each entry's file for a `models` (alone or beside a bone map), what each item's fields name for a `list`, nothing for any other. */
export function modelsNamed(spec: ParamSpec, value: unknown): unknown[] {
  if (spec.kind === 'model') return [value]
  if (spec.kind === 'models') return listOf(value).map((entry) => (typeof entry === 'string' ? entry : objectRecord(entry).file))
  const fields = itemFields(spec)
  return listOf(value).flatMap((entry) => fields.flatMap(([name, field]) => modelsNamed(field, objectRecord(entry)[name])))
}

/** One model a param of one component names (see modelsNamed), as the reference walk meets it. */
export interface ModelParamCheck {
  componentType: string
  param: string
  /** From the prop the scene or prefab wrote, else the component's default. */
  value: unknown
  file: string
}

/**
 * Checks one model a param names: empty means "use the shape" (or, in a list,
 * an entry the runtime skips) and is fine, anything else must name a model the
 * project ships (`missing-model`) that requires no glTF extension the engine
 * lacks (`unsupported-model-extension`): such a file never loads.
 */
export function checkModelParam(check: ModelParamCheck, context: ValidationContext): void {
  const { componentType, param, value, file } = check
  if (typeof value !== 'string' || value === '') return
  const ref = `${componentType}.${param}`
  if (!context.modelRefs.has(value)) {
    add(context, 'error', 'missing-model', `Component "${componentType}" param "${param}" references missing model "${value}".${artGlobHint(value, context.artFiles)}`, file, ref)
    return
  }
  for (const extension of context.modelUnsupportedExtensions.get(value) ?? []) {
    add(
      context,
      'error',
      'unsupported-model-extension',
      `Component "${componentType}" param "${param}" references "${value}", which requires the glTF extension "${extension}": the engine does not support it, so the model does not load. Export the file without it.`,
      file,
      ref,
    )
  }
}

/**
 * A Model that declares both a `src` and a non-default `shape` draws the glTF
 * and ignores the shape (inference 10): the shape is a leftover worth a
 * warning. The default `box` is not one: an editor writes `shape` as soon as
 * the dropdown is touched and has no way to remove the key, so only a value
 * the user can set back to the default counts, and setting it back clears
 * the warning.
 */
export function checkModelShapeIgnored(
  component: SceneComponentJson,
  { file, ref }: { file: string; ref: string },
  context: ValidationContext,
): void {
  if (component.type !== 'Model') return
  const props = objectRecord(component.props)
  if (typeof props.src !== 'string' || props.src === '' || props.shape === undefined || props.shape === 'box') return
  add(
    context,
    'warning',
    'model-shape-ignored',
    `Model on "${ref}" declares both src and shape ${JSON.stringify(props.shape)}; src wins and the shape is ignored (set the shape back to box to clear this).`,
    file,
    ref,
  )
}
