import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  GROUND_PNG_MISSING, GROUND_PNG_UNREADABLE, HeightmapPngError, groundPngUnbundled,
  heightmapProjectPath, readHeightmapPng, readWeightMapPng, resolveGroundAsset,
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

/** Offer only textures the viewport can resolve to the selected project file. */
export function groundTextureChoices(art: ArtItem[]): ArtItem[] {
  return art.flatMap((item) => {
    if (item.kind !== 'image' || item.unbuilt) return []
    const uri = projectImageRef(item)
    const resolved = resolveGroundAsset(uri, (ref) => ref === item.path ? item.url : ref)
    return resolved === item.url ? [{ ...item, uri }] : []
  })
}

function projectImageRef(item: ArtItem): string {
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

type PngResult = { status: 'valid' } | { status: 'invalid'; message: string }
type PngCheck = PngResult | { status: 'pending' }
type GroundImageKind = 'heightmap' | 'weight map'

async function checkPng(url: string, kind: GroundImageKind, signal: AbortSignal): Promise<PngResult> {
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

/** Check one candidate at a time, and do not offer invalid images or stale results. */
export function useHeightmapChoices(art: ArtItem[]): ArtItem[] | undefined {
  const [result, setResult] = useState<{ art: ArtItem[]; choices: ArtItem[] } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    reportRejection(usableHeightmaps(groundPngChoices(art), signal).then((choices) => {
      if (!signal.aborted) setResult({ art, choices })
    }), 'find project height PNGs')
    return () => controller.abort()
  }, [art])
  return result?.art === art ? result.choices : undefined
}

async function usableHeightmaps(candidates: ArtItem[], signal: AbortSignal): Promise<ArtItem[]> {
  const choices: ArtItem[] = []
  for (const candidate of candidates) {
    if (signal.aborted) break
    const check = await checkPng(candidate.url, 'heightmap', signal)
    if (check.status === 'valid') choices.push(candidate)
  }
  return choices
}

type WeightChoice = { status: 'pending' } | { status: 'invalid'; ref: string; message: string } | { status: 'dropped' }

/**
 * Confirm only after the reader accepts the candidate; a newer choice supersedes the old one.
 * The check takes a moment, and the ground can be edited meanwhile: `onAccept` is the one of
 * the render the check ends in, so it writes over the ground as it is then. `materials` tells
 * one set of materials from another: a choice made for other materials is dropped, and said.
 */
export function useWeightImageChoice(onAccept: (ref: string) => void, materials: string) {
  const request = useRef<AbortController>(null)
  const latest = useRef({ onAccept, materials })
  const [choice, setChoice] = useState<(WeightChoice & { materials: string }) | null>(null)
  useLayoutEffect(() => { latest.current = { onAccept, materials } })
  useLayoutEffect(() => () => request.current?.abort(), [])
  const choose = (item: ArtItem): void => {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setChoice({ status: 'pending', materials })
    reportRejection(checkPng(item.url, 'weight map', controller.signal).then((result) => {
      if (controller.signal.aborted) return
      const now = latest.current
      if (now.materials !== materials) setChoice({ status: 'dropped', materials: now.materials })
      else if (result.status === 'invalid') setChoice({ ...result, ref: item.uri, materials })
      else {
        setChoice(null)
        now.onAccept(item.uri)
      }
    }), 'check chosen ground weight PNG')
  }
  // An answer about other materials says nothing of these.
  const shown = choice && (choice.status === 'pending' || choice.materials === materials) ? choice : null
  return { choice: shown, choose }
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
