import { useState } from 'react'
import { isBundledArtPath, withArtSubfolders } from '@waica/engine'
import type { ProjectFS } from '../fs/project-fs'
import { reportRejection } from '../report-rejection'
import type { ArtItem } from './use-project-art'

const MAIN = 'src/main.ts'

/** Rewrites the one-level art glob of src/main.ts; false when it holds none to rewrite. */
async function includeSubfolders(fs: ProjectFS): Promise<boolean> {
  const bytes = await fs.readFile(MAIN)
  const next = bytes && withArtSubfolders(new TextDecoder().decode(bytes))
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
    if (await includeSubfolders(fs)) onFixed()
    else setFailed(true)
  }
  return (
    <div className="ed-warn-card">
      ⚠ Art in subfolders is not offered: {MAIN} does not bundle it.{' '}
      {failed ? (
        <span>Its art glob is not the template’s, so change it by hand to ./art/**/*.</span>
      ) : (
        <button className="ed-mini" type="button" onClick={() => reportRejection(fix(), 'include art subfolders')}>
          Include subfolders
        </button>
      )}
    </div>
  )
}
