// Which file a `blob:` or `data:` url came from, for the messages that name it:
// the editor serves a project's art as blobs, and a build may inline a small
// file. Any other url already says its file, so it is not kept.

const uris = new Map<string, string>()

const hidesItsFile = (url: string): boolean => url.startsWith('blob:') || url.startsWith('data:')

/** Remembers the uri that `url` was resolved from, when the url does not say it, and gives `url` back. */
export function rememberAssetUri(url: string, uri: string): string {
  if (url !== uri && hidesItsFile(url)) uris.set(url, uri)
  return url
}

/** How a message names the file behind `url`: by its uri when the url hides it. A `data:` url of unknown uri is cut before its content. */
export function assetName(url: string): string {
  const shown = url.startsWith('data:') ? url.split(',', 1)[0] : url
  return uris.get(url) ?? shown ?? url
}
