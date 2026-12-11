import { useState } from 'react'
import { globsArtSubfolders, isBundledArtPath, withArtSubfolders } from '@waica/engine'
import type { ProjectFS } from '../fs/project-fs'
import { reportRejection } from '../report-rejection'
import type { ArtItem } from './use-project-art'

const MAIN = 'src/main.ts'

/**
 * Makes src/main.ts glob subfolders; false when it holds no glob to rewrite.
 * One that already globs them (a second click, an edit by hand) is left as is.
 */
async function includeSubfolders(fs: ProjectFS): Promise<boolean> {
  const bytes = await fs.readFile(MAIN)
  const source = bytes ? new TextDecoder().decode(bytes) : ''
  if (globsArtSubfolders(source)) return true
  const next = withArtSubfolders(source)
  if (!next) return false
  await fs.writeFile(MAIN, new TextEncoder().encode(next))
  return true
}

/**
 * Shown when the Project holds art its build skips because src/main.ts globs
 * one level (ADR 0049): the pickers leave those files out, so say why.
 */
export function ArtSubfoldersNotice({ fs, art, onFixed }: { fs: ProjectFS; art: readonly ArtItem[]; onFixed: () => void }) {
  const [failed, setFailed] = useState(false)
  if (!art.some((item) => item.unbuilt && isBundledArtPath(item.path, true))) return null
  const fix = async (): Promise<void> => {
    const included = await includeSubfolders(fs)
    setFailed(!included)
    if (included) onFixed()
  }
  return (
    <div className="ed-warn-card">
      ⚠ Art in subfolders is not offered: {MAIN} does not bundle it.{' '}
      {failed && <span>Its art glob is not the template’s, so change it by hand to ./art/**/*, then press again. </span>}
      <button className="ed-mini" type="button" onClick={() => reportRejection(fix(), 'include art subfolders')}>
        Include subfolders
      </button>
    </div>
  )
}
