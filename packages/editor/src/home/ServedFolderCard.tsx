import { useEffect, useMemo, useState } from 'react'
import { ServedFS, type ServedProject } from '../fs/served-fs'
import { reportRejection } from '../report-rejection'
import { ArchetypePicker } from './ArchetypePicker'
import { createServedProject, openServedProject, type ProjectSink } from './home-projects'

/** Whether the Served Folder is empty: null until its tree is read. */
function useServedFolderEmpty(fs: ServedFS): boolean | null {
  const [read, setRead] = useState<{ fs: ServedFS; empty: boolean } | null>(null)
  useEffect(() => {
    let live = true
    const listed = fs.tree().then((tree) => {
      if (live) setRead({ fs, empty: tree.length === 0 })
    })
    reportRejection(listed, 'list the served folder')
    return () => {
      live = false
    }
  }, [fs])
  return read?.fs === fs ? read.empty : null
}

/**
 * The folder `waica <dir>` serves (ADR 0048), on Home: open it, or, while it
 * is empty, pick an archetype and create a project straight into it.
 */
export function ServedFolderCard({ served, busy, sink }: { served: ServedProject; busy: boolean; sink: ProjectSink }) {
  const fs = useMemo(() => new ServedFS(served), [served])
  const empty = useServedFolderEmpty(fs)
  const [picking, setPicking] = useState(false)
  const open = (): void => reportRejection(openServedProject(fs, sink.onOpen), 'open the served folder')
  return (
    <>
      <button className="home-resume" onClick={empty ? () => setPicking(true) : open} disabled={busy || empty === null}>
        <span className="home-card-icon">🗂</span>
        <span className="home-resume-text">
          <strong>{empty ? `Create a project in “${fs.name}”` : `Open “${fs.name}”`}</strong>
          <span>{`${fs.diskPath} — served by the waica CLI, so any browser saves to it.`}</span>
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
