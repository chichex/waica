import { useEffect, useMemo, useState } from 'react'
import { ServedFS, type ServedProject } from '../fs/served-fs'
import { reportRejection } from '../report-rejection'
import { ArchetypePicker } from './ArchetypePicker'
import { createServedProject, openServedProject, type ProjectSink } from './home-projects'

/** What Home knows of the Served Folder: still listing it, empty, holding files, or not listed (and why). */
type FolderListing = { state: 'reading' } | { state: 'empty' } | { state: 'filled' } | { state: 'unlisted'; reason: string }

/** The Served Folder's listing, read once per folder. */
function useServedFolderListing(fs: ServedFS): FolderListing {
  const [read, setRead] = useState<{ fs: ServedFS; listing: FolderListing } | null>(null)
  useEffect(() => {
    let live = true
    const settle = (listing: FolderListing): void => {
      if (live) setRead({ fs, listing })
    }
    const listed = fs.tree().then(
      (tree) => settle({ state: tree.length === 0 ? 'empty' : 'filled' }),
      (error: unknown) => settle({ state: 'unlisted', reason: error instanceof Error ? error.message : String(error) }),
    )
    reportRejection(listed, 'list the served folder')
    return () => {
      live = false
    }
  }, [fs])
  return read?.fs === fs ? read.listing : { state: 'reading' }
}

/**
 * The folder `waica <dir>` serves (ADR 0048), on Home: open it, or, while it
 * is empty, pick an archetype and create a project straight into it. When
 * the CLI cannot list it the card says why and still opens it: opening
 * reads the scene, not the listing.
 */
export function ServedFolderCard({ served, busy, sink }: { served: ServedProject; busy: boolean; sink: ProjectSink }) {
  const fs = useMemo(() => new ServedFS(served), [served])
  const listing = useServedFolderListing(fs)
  const empty = listing.state === 'empty'
  const [picking, setPicking] = useState(false)
  const open = (): void => reportRejection(openServedProject(fs, sink.onOpen), 'open the served folder')
  return (
    <>
      <button className="home-resume" onClick={empty ? () => setPicking(true) : open} disabled={busy || listing.state === 'reading'}>
        <span className="home-card-icon">🗂</span>
        <span className="home-resume-text">
          <strong>{empty ? `Create a project in “${fs.name}”` : `Open “${fs.name}”`}</strong>
          <span>{`${fs.diskPath} — served by the waica CLI, so any browser saves to it.`}</span>
          {listing.state === 'unlisted' && <span>{`Could not list it: ${listing.reason}`}</span>}
        </span>
      </button>
      {picking && (
        <ArchetypePicker
          into={fs.name}
          onPick={(archetypeId, name, start) => {
            setPicking(false)
            reportRejection(createServedProject(fs, { name, start, archetypeId }, sink), 'create project in the served folder')
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  )
}
