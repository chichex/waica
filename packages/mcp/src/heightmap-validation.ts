import { HeightmapPngError, heightmapConflicts, heightmapLabel, heightmapProjectPath, readHeightmapFields, readHeightmapPng, type SceneComponentJson } from '@waica/engine'
import type { FileHandle } from 'node:fs/promises'
import { artGlobHint } from './art-files.js'
import { objectRecord } from './component-metadata.js'
import { withProjectImage } from './texture-reference-validation.js'
import { add, type ComponentSite, type ValidationContext } from './validation-context.js'

type HeightmapSite = Pick<ComponentSite, 'file' | 'ref'> & {
  /** Only a scene, not a prefab definition, determines the space. */
  readonly space?: ComponentSite['space']
  readonly transform?: object
}

/** Check a complete Model, never a standalone partial override. Queue only the heightmaps actually named. */
export function checkHeightmaps(components: readonly SceneComponentJson[], site: HeightmapSite, context: ValidationContext): void {
  const models = components.filter(({ type }) => type === 'Model')
  const grounds = models.map(({ props }) => objectRecord(props)).filter((props) => Object.hasOwn(props, 'heightmap'))
  if (grounds.length === 0) return
  const { file, ref } = site
  const report = (why: string): void => add(context, 'error', 'invalid-heightmap-param', `Ground on "${ref}": ${why}.`, file, ref)
  checkPlacement(site, report)
  if (models.length > 1) report('only one Model can declare the ground on an entity')
  if (components.some(({ type }) => type === 'Collider' || type === 'RigidBody')) report('a heightmap has its own fixed mesh Collider; remove explicit Collider and RigidBody components')
  const images = (context.heightmaps ??= [])
  for (const props of grounds) {
    const reference = checkFields(props, report)
    if (reference !== null) images.push({ reference, file, ref })
  }
}

function checkPlacement({ space, transform }: HeightmapSite, report: (why: string) => void): void {
  if (space === '2d') report('heightmaps require a 3D scene')
  for (const key of ['rotation', 'scale']) {
    if (transform && Object.hasOwn(transform, key)) report(`remove the written ${key}; only position places the ground`)
  }
}

function checkFields(props: Record<string, unknown>, report: (why: string) => void): string | null {
  const conflicts = heightmapConflicts(props)
  if (conflicts.length) report(`heightmap excludes ${conflicts.join(', ')}`)
  const { problem } = readHeightmapFields(props)
  if (problem) report(problem)
  const { heightmap } = props
  return typeof heightmap === 'string' && heightmapProjectPath(heightmap) ? heightmap : null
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

async function imageProblem(projectPath: string, reference: string, context: ValidationContext): Promise<string | null> {
  const path = heightmapProjectPath(reference)
  if (!path) return 'must reference a project PNG'
  if (path.startsWith('src/art/') && !context.textureRefs.art.has(reference)) {
    return `not bundled by the project.${artGlobHint(reference, context.artFiles)}`
  }
  try {
    const read = await withProjectImage(projectPath, path, (handle) => readHeightmapPng(pngStream(handle)))
    return read ? null : 'missing or not a regular file inside the project'
  } catch (error: unknown) {
    return error instanceof HeightmapPngError ? error.message : 'could not read project PNG'
  }
}

export async function checkHeightmapImages(projectPath: string, context: ValidationContext): Promise<void> {
  const checked = new Map<string, string | null>()
  for (const { reference, file, ref } of context.heightmaps ?? []) {
    if (!checked.has(reference)) checked.set(reference, await imageProblem(projectPath, reference, context))
    const why = checked.get(reference)
    if (why) add(context, 'error', 'invalid-heightmap-image', `Ground on "${ref}": "${heightmapLabel(reference)}": ${why}`, file, ref)
  }
}
