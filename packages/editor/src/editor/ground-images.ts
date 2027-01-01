import { useEffect, useState } from 'react'
import {
  GROUND_PNG_MISSING, GROUND_PNG_UNREADABLE, HeightmapPngError, groundPngUnbundled,
  heightmapProjectPath, readHeightmapPng, readWeightMapPng,
} from '@waica/engine'
import { reportRejection } from '../report-rejection'
import type { ArtItem } from './use-project-art'

/** Project PNGs the game can resolve; public files are named by their served URL. */
export function groundPngChoices(art: ArtItem[]): ArtItem[] {
  return art.flatMap((item) => {
    if (item.kind !== 'image' || item.unbuilt) return []
    const uri = projectImageRef(item)
    return heightmapProjectPath(uri) === item.path ? [{ ...item, uri }] : []
  })
}

export function projectImageRef(item: ArtItem): string {
  return item.path.startsWith('public/')
    ? `/${item.path.slice('public/'.length).split('/').map(encodeURIComponent).join('/')}`
    : item.uri
}

export function weightImageSite(reference: string, art: ArtItem[], files: ReadonlyMap<string, string>): ArtItem | string {
  const path = heightmapProjectPath(reference)
  const item = art.find((candidate) => candidate.path === path)
  if (path?.startsWith('src/art/') && files.get(path) !== '') return groundPngUnbundled(files.get(path) ?? '')
  return item ?? GROUND_PNG_MISSING
}

type PngCheck = { status: 'pending' } | { status: 'valid' } | { status: 'invalid'; message: string }
type GroundImageKind = 'heightmap' | 'weight map'

async function checkPng(url: string, kind: GroundImageKind, signal: AbortSignal): Promise<PngCheck> {
  try {
    const response = await fetch(url, { signal })
    if (!response.ok || !response.body) return { status: 'invalid', message: GROUND_PNG_UNREADABLE }
    if (kind === 'weight map') await readWeightMapPng(response.body)
    else await readHeightmapPng(response.body)
    return { status: 'valid' }
  } catch (error: unknown) {
    return { status: 'invalid', message: error instanceof HeightmapPngError ? error.message : GROUND_PNG_UNREADABLE }
  }
}

/** Never show a completed check for another image, even while the next one is loading. */
export function useGroundPngCheck(url: string | undefined, kind: GroundImageKind): PngCheck {
  const [result, setResult] = useState<{ url: string; kind: GroundImageKind; check: PngCheck } | null>(null)
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    reportRejection(checkPng(url, kind, controller.signal).then((check) => {
      if (!controller.signal.aborted) setResult({ url, kind, check })
    }), 'check ground PNG')
    return () => controller.abort()
  }, [url, kind])
  return result?.url === url && result?.kind === kind ? result.check : { status: 'pending' }
}
