import { heightmapLabel, heightmapProjectPath, resolveGroundAsset } from '../heightmap-fields.js'
import { HeightmapPngError, readHeightmapPng, type HeightmapImage } from './heightmap-png.js'

export interface HeightmapRequest {
  readonly label: string
  readonly url: string | null
}

/** Only a trusted Project resolver can introduce a blob or inline URL. Network requests stay on the Project's origin. */
export function heightmapRequest(ref: string, resolve: (ref: string) => string): HeightmapRequest {
  const label = heightmapLabel(ref)
  return { label, url: heightmapProjectPath(ref) === null ? null : resolvedUrl(ref, resolve) }
}

function resolvedUrl(ref: string, resolve: (ref: string) => string): string | null {
  try {
    const url = resolveGroundAsset(ref, resolve)
    if (url !== ref && /^(blob|data):/.test(url)) return url
    const base = globalThis.document?.baseURI ?? 'http://localhost/'
    const parsed = new URL(url, base)
    const origin = globalThis.location?.origin ?? new URL(base).origin
    return /^https?:$/.test(parsed.protocol) && parsed.origin === origin ? url : null
  } catch {
    return null
  }
}

export async function loadHeightmap(url: string | null, signal: AbortSignal): Promise<HeightmapImage> {
  if (url === null) throw new HeightmapPngError('heightmap must resolve to an image of the project')
  let response: Response
  try {
    response = await fetch(url, { redirect: 'error', signal })
  } catch {
    throw new HeightmapPngError('could not fetch project PNG')
  }
  if (response.ok && response.body) return readHeightmapPng(response.body)
  await response.body?.cancel().catch(() => undefined)
  throw new HeightmapPngError('could not read project PNG')
}
