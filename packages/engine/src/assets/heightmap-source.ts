import { heightmapLabel, heightmapProjectPath, resolveGroundAsset } from '../heightmap-fields.js'
import { HeightmapPngError, readHeightmapPng, readWeightMapPng, type HeightmapImage, type WeightMapImage } from './heightmap-png.js'

export interface HeightmapRequest {
  readonly label: string
  readonly url: string | null
}

/** Authored references are Project paths; only the trusted resolver can introduce a URL. */
export function heightmapRequest(ref: string, resolve: (ref: string) => string): HeightmapRequest {
  const label = heightmapLabel(ref)
  return { label, url: heightmapProjectPath(ref) === null ? null : resolvedUrl(ref, resolve) }
}

function resolvedUrl(ref: string, resolve: (ref: string) => string): string | null {
  try {
    const url = resolveGroundAsset(ref, resolve)
    const fromResolver = url !== ref
    if (fromResolver && /^(blob|data):/.test(url)) return url
    return networkUrl(url, fromResolver)
  } catch {
    return null
  }
}

/** Normalize the fetch URL so different path spellings share one cache entry. */
function networkUrl(url: string, fromResolver: boolean): string | null {
  const base = globalThis.document?.baseURI ?? 'http://localhost/'
  const parsed = new URL(url, base)
  if (!/^https?:$/.test(parsed.protocol)) return null
  const origin = globalThis.location?.origin ?? new URL(base).origin
  if (!fromResolver && parsed.origin !== origin) return null
  parsed.hash = ''
  return parsed.href
}

export async function loadHeightmap(url: string | null, signal: AbortSignal): Promise<HeightmapImage> {
  return readHeightmapPng(await projectPng(url, signal))
}

export async function loadWeightMap(url: string | null, signal: AbortSignal): Promise<WeightMapImage> {
  return readWeightMapPng(await projectPng(url, signal))
}

async function projectPng(url: string | null, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  if (url === null) throw new HeightmapPngError('reference must resolve to an image of the project')
  let response: Response
  try {
    response = await fetch(url, { redirect: 'error', signal })
  } catch {
    throw new HeightmapPngError('could not fetch project PNG')
  }
  if (response.ok && response.body) return response.body
  await response.body?.cancel().catch(() => undefined)
  throw new HeightmapPngError('could not read project PNG')
}
