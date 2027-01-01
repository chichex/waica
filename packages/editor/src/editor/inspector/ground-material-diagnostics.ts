import {
  groundPngProblem, groundTextureLabel, projectTextureHint, readHeightmapFields, resolvesProjectTexture,
  type GroundMaterialIssue, type ProjectTexturePaths,
} from '@waica/engine'
import { useArchetype } from '../../project/archetype'
import { useGroundPngCheck, weightImageSite } from '../ground-images'
import type { ArtItem } from '../use-project-art'

function projectTexturePaths(files: ReadonlyMap<string, string>, archetypeImages: string[]): ProjectTexturePaths {
  const art = new Set(archetypeImages)
  const served = new Set<string>()
  for (const [path, hint] of files) {
    if (hint) continue
    if (path.startsWith('public/')) served.add(path.slice('public/'.length))
    else art.add(path)
  }
  return { art, served }
}

function missingLayerTexture(layers: readonly { texture: string }[], files: ReadonlyMap<string, string>, facts: { paths: ProjectTexturePaths; entity: string }): GroundMaterialIssue | undefined {
  const { paths, entity } = facts
  for (const [index, { texture }] of layers.entries()) {
    if (!texture || resolvesProjectTexture(texture, paths)) continue
    const label = groundTextureLabel(texture)
    const hint = label !== texture ? '' : files.get(texture) || projectTextureHint(texture, paths)
    const ref = `Model.groundMaterials.layers[${index}].texture`
    return { field: `layers.${index}.texture`, message: `Ground on "${entity}" param "${ref}" references missing texture "${label}".${hint}` }
  }
  return undefined
}

/** Follow validate_project's order: authored fields, layer references, then the weight PNG. */
export function useGroundMaterialIssue({ props, art, entity, textureFiles }: {
  props: Record<string, unknown>; art: ArtItem[]; entity: string; textureFiles?: ReadonlyMap<string, string>
}): GroundMaterialIssue | undefined {
  const archetype = useArchetype()
  const result = readHeightmapFields(props)
  const group = result.fields?.groundMaterials
  const images = archetype.art.filter((item) => item.kind === 'image').map((item) => item.uri)
  const issue = result.materialIssue ?? (textureFiles && group && missingLayerTexture(group.layers, textureFiles, { paths: projectTexturePaths(textureFiles, images), entity }))
  const ref = !issue && group?.source === 'map' ? group.weightMap : undefined
  const weightIssue = useWeightImageIssue(ref, art, textureFiles)
  return issue ?? weightIssue
}

function useWeightImageIssue(ref: string | undefined, art: ArtItem[], files?: ReadonlyMap<string, string>): GroundMaterialIssue | undefined {
  const site = ref && files ? weightImageSite(ref, art, files) : undefined
  const check = useGroundPngCheck(typeof site === 'object' ? site.url : undefined, 'weight map')
  const pngProblem = typeof site === 'string' ? site : check.status === 'invalid' ? check.message : null
  return ref && pngProblem ? { field: 'weightMap', message: groundPngProblem(ref, pngProblem) } : undefined
}
