import { GROUND_PNG_MISSING, GROUND_PNG_UNREADABLE, HeightmapPngError, groundPngProblem, groundPngUnbundled, heightmapConflicts, heightmapProjectPath, readHeightmapFields, readHeightmapPng, readWeightMapPng, type SceneComponentJson } from '@waica/engine'
import type { FileHandle } from 'node:fs/promises'
import { artGlobHint } from './art-files.js'
import { objectRecord } from './component-metadata.js'
import { checkGroundLayerTextures, withProjectImage } from './texture-reference-validation.js'
import { add, type ComponentSite, type ValidationContext } from './validation-context.js'

type HeightmapSite = Pick<ComponentSite, 'file' | 'ref'> & {
  /** Only a scene, not a prefab definition, determines the space. */
  readonly space?: ComponentSite['space']
  readonly transform?: object
}

/** Check a complete Model, never a standalone partial override. Queue only the heightmaps actually named. */
export function checkHeightmaps(components: readonly SceneComponentJson[], site: HeightmapSite, context: ValidationContext): void {
  const models = components.filter(({ type }) => type === 'Model')
  const { file, ref } = site
  const report = (why: string): void => add(context, 'error', 'invalid-heightmap-param', `Ground on "${ref}": ${why}.`, file, ref)
  const grounds = models.map(({ props }) => objectRecord(props)).filter((props) => {
    if (Object.hasOwn(props, 'heightmap')) return true
    if (Object.hasOwn(props, 'groundMaterials')) report('groundMaterials requires a Model with a heightmap')
    return false
  })
  if (grounds.length === 0) return
  checkPlacement(site, report)
  if (models.length > 1) report('only one Model can declare the ground on an entity')
  if (components.some(({ type }) => type === 'Collider' || type === 'RigidBody')) report('a heightmap has its own fixed mesh Collider; remove explicit Collider and RigidBody components')
  for (const props of grounds) checkFields(props, { site, report, context })
}

function checkPlacement({ space, transform }: HeightmapSite, report: (why: string) => void): void {
  if (space === '2d') report('heightmaps require a 3D scene')
  for (const key of ['rotation', 'scale']) {
    if (transform && Object.hasOwn(transform, key)) report(`remove the written ${key}; only position places the ground`)
  }
}

function checkFields(props: Record<string, unknown>, { site, report, context }: {
  site: HeightmapSite; report: (why: string) => void; context: ValidationContext
}): void {
  const conflicts = heightmapConflicts(props)
  if (conflicts.length) report(`heightmap excludes ${conflicts.join(', ')}`)
  const { fields, problem } = readHeightmapFields(props)
  if (problem) report(problem)
  const { file, ref } = site
  const images = (context.heightmaps ??= [])
  const { heightmap } = props
  if (typeof heightmap === 'string' && heightmapProjectPath(heightmap)) images.push({ reference: heightmap, file, ref, kind: 'heightmap' })
  const group = fields?.groundMaterials
  if (!group) return
  checkGroundLayerTextures(group.layers, site, context)
  if (group.source === 'map') images.push({ reference: group.weightMap, file, ref, kind: 'weight map' })
}

function pngStream(handle: FileHandle): ReadableStream<Uint8Array> {
  return new ReadableStream({
    async pull(controller) {
      const block = new Uint8Array(16_384)
      const { bytesRead } = await handle.read(block)
      if (bytesRead > 0) controller.enqueue(block.subarray(0, bytesRead))
      else controller.close()
    },
  })
}

type GroundImage = NonNullable<ValidationContext['heightmaps']>[number]

async function imageProblem(projectPath: string, { reference, kind }: GroundImage, context: ValidationContext): Promise<string | null> {
  const path = heightmapProjectPath(reference)
  if (!path) return 'must reference a project PNG'
  if (path.startsWith('src/art/') && !context.textureRefs.art.has(reference)) {
    return groundPngUnbundled(artGlobHint(reference, context.artFiles))
  }
  try {
    const read = await withProjectImage(projectPath, path, async (handle) => {
      const stream = pngStream(handle)
      if (kind === 'weight map') await readWeightMapPng(stream)
      else await readHeightmapPng(stream)
      return true
    })
    return read ? null : GROUND_PNG_MISSING
  } catch (error: unknown) {
    return error instanceof HeightmapPngError ? error.message : GROUND_PNG_UNREADABLE
  }
}

export async function checkHeightmapImages(projectPath: string, context: ValidationContext): Promise<void> {
  const checked = new Map<string, string | null>()
  for (const image of context.heightmaps ?? []) {
    const { reference, file, ref, kind } = image
    const key = `${kind}:${heightmapProjectPath(reference) ?? reference}`
    if (!checked.has(key)) checked.set(key, await imageProblem(projectPath, image, context))
    const why = checked.get(key)
    const code = kind === 'heightmap' ? 'invalid-heightmap-image' : 'invalid-weight-map-image'
    if (why) add(context, 'error', code, `Ground on "${ref}": ${groundPngProblem(reference, why)}`, file, ref)
  }
}
