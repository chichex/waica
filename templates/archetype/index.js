// @ts-check
// The package root a game imports (`import { ARCHETYPE } from 'waica-archetype-arena'`):
// the manifest, with each art file's URL for the browser. Its bundler (the
// Project's Vite) turns `new URL(…, import.meta.url)` into a served file.
import { ARCHETYPE as MANIFEST } from './manifest.js'

/** @type {Record<string, string>} */
const ART_URLS = {
  'hero.png': new URL('./assets/hero.png', import.meta.url).href,
  'gem.png': new URL('./assets/gem.png', import.meta.url).href,
  'floor.png': new URL('./assets/floor.png', import.meta.url).href,
}

const URL_BY_URI = Object.fromEntries(MANIFEST.art.map((art) => [art.uri, ART_URLS[art.file] ?? art.uri]))

/** @satisfies {import('@waica/engine').BrowserArchetypeManifest} */
export const ARCHETYPE = {
  ...MANIFEST,
  registry: { ...MANIFEST.registry, resolveAsset: (/** @type {string} */ uri) => URL_BY_URI[uri] ?? uri },
  artUrls: ART_URLS,
}
