import {
  groundFieldProblem, groundPngProblem, groundTextureLabel, projectTextureHint, readHeightmapFields, resolvesProjectTexture, sixteenBitTextureWarning,
  type GroundMaterialIssue, type ProjectTexturePaths,
} from '@waica/engine'
import { useArchetype } from '../../project/archetype'
import { useGroundPngCheck, weightImageSite } from '../ground-images'
import type { ArtItem } from '../use-project-art'

type TextureFacts = ProjectTexturePaths & { sixteenBit: ReadonlySet<string> }

function projectTexturePaths(files: ReadonlyMap<string, string>, archetypeImages: string[], images: ArtItem[]): TextureFacts {
  const art = new Set(archetypeImages)
  const served = new Set<string>()
  for (const [path, hint] of files) {
    if (hint) continue
    if (path.startsWith('public/')) served.add(path.slice('public/'.length))
    else art.add(path)
  }
  const sixteenBit = new Set(images.filter((image) => image.sixteenBit && !image.unbuilt).map((image) => image.path.replace(/^public\//, '')))
  return { art, served, sixteenBit }
}

function layerTextureMessage(value: string, where: string, { paths, files }: { paths: TextureFacts; files: ReadonlyMap<string, string> }): string | undefined {
  const label = groundTextureLabel(value)
  if (resolvesProjectTexture(value, paths)) return sixteenBitTextureWarning({ value, where, label }, paths)
  const hint = label !== value ? '' : files.get(value) || projectTextureHint(value, paths)
  return `${where} references missing texture "${label}".${hint}`
}

function firstLayerTextureIssue(layers: readonly { texture: string }[], entity: string, facts: { paths: TextureFacts; files: ReadonlyMap<string, string> }): GroundMaterialIssue | undefined {
  for (const [index, { texture }] of layers.entries()) {
    if (!texture) continue
    const where = `Ground on "${entity}" param "Model.groundMaterials.layers[${index}].texture"`
    const message = layerTextureMessage(texture, where, facts)
    if (message) return { field: `layers.${index}.texture`, message }
  }
  return undefined
}

/** What the game's reader refuses in the ground itself, by the Model prop it is about, in validate_project's words. */
export function groundBaseProblem(entity: string, props: Record<string, unknown>): { key: string; message: string } | undefined {
  const { problem, field, materialIssue } = readHeightmapFields(props)
  return problem !== null && field && !materialIssue ? { key: field, message: groundFieldProblem(entity, problem) } : undefined
}

/** Follow validate_project's order: authored fields, layer references, then the weight PNG. */
export function useGroundMaterialIssue({ props, art, entity, textureFiles }: {
  props: Record<string, unknown>; art: ArtItem[]; entity: string; textureFiles?: ReadonlyMap<string, string>
}): GroundMaterialIssue | undefined {
  const archetype = useArchetype()
  const result = readHeightmapFields(props)
  const group = result.fields?.groundMaterials
  const images = archetype.art.filter((item) => item.kind === 'image').map((item) => item.uri)
  const textureIssue = textureFiles && group && firstLayerTextureIssue(group.layers, entity, {
    paths: projectTexturePaths(textureFiles, images, art), files: textureFiles,
  })
  const ref = !textureIssue && group?.source === 'map' ? group.weightMap : undefined
  const weightIssue = useWeightImageIssue({ ref, entity }, art, textureFiles)
  const issue = result.materialIssue
  return issue ? { ...issue, message: groundFieldProblem(entity, issue.message) } : textureIssue ?? weightIssue
}

function useWeightImageIssue({ ref, entity }: { ref?: string; entity: string }, art: ArtItem[], files?: ReadonlyMap<string, string>): GroundMaterialIssue | undefined {
  const site = ref && files ? weightImageSite(ref, art, files) : undefined
  const check = useGroundPngCheck(typeof site === 'object' ? site.url : undefined, 'weight map')
  const problem = typeof site === 'string' ? site : check.status === 'invalid' ? check.message : undefined
  return ref && problem ? { field: 'weightMap', message: groundPngProblem(entity, ref, problem) } : undefined
}
