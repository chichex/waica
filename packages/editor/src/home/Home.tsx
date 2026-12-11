import { useState } from 'react'
import type { ProjectFS } from '../fs/project-fs'
import type { ServedProject } from '../fs/served-fs'
import type { StoredSession } from '../fs/session'
import { reportRejection } from '../report-rejection'
import { ArchetypePicker } from './ArchetypePicker'
import { createProject, openDemo, openProjectFolder } from './home-projects'
import { RecentProjects } from './RecentProjects'
import { ServedFolderCard } from './ServedFolderCard'
import { useRecents } from './use-recents'

export function Home({
  onOpen,
  resume,
  onResume,
  onDeleted,
  served = null,
}: {
  onOpen(fs: ProjectFS): void
  /** Last session needing a click to re-grant folder access (App.tsx). */
  resume?: StoredSession | null
  onResume?(): void
  /** A project folder was deleted from disk: App.tsx drops any session on it. */
  onDeleted?(name: string): void
  /** The folder the waica CLI serves this page with, if any (ADR 0048). */
  served?: ServedProject | null
}) {
  const canFS = typeof window.showDirectoryPicker === 'function'
  const [busy, setBusy] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const recents = useRecents({ onOpen, setBusy, onDeleted })

  return (
    <div className="home">
      <div className="home-hero">
        <h1>🐕 Waica Editor</h1>
        <p>Pick the game you want to make, drag pieces in, hit Play. Your files, your folder.</p>
      </div>

      {resume && <ResumeCard name={resume.name} onResume={onResume} />}
      {served && <ServedFolderCard served={served} busy={!!busy} sink={{ onOpen, setBusy }} />}

      <HomeCards
        canFS={canFS}
        busy={!!busy}
        onCreate={() => setPicking(true)}
        onOpenFolder={() => reportRejection(openProjectFolder(onOpen), 'open project folder')}
        onDemo={() => reportRejection(openDemo(onOpen), 'open demo project')}
      />

      {busy && <p className="home-busy">{busy}</p>}
      {!canFS && <NoFolderAccess served={served !== null} />}

      <RecentProjects recents={recents} busy={!!busy} />

      {picking && (
        <ArchetypePicker
          onPick={(archetypeId, name, start) => {
            setPicking(false)
            reportRejection(createProject({ name, start, archetypeId }, { onOpen, setBusy }), 'create project')
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  )
}

/** Why Create and Open are off in this browser, and the way to a real folder that works in it. */
function NoFolderAccess({ served }: { served: boolean }) {
  return (
    <p className="home-warn">
      This browser cannot open folders by itself: the File System Access API is only in Chrome and Edge.{' '}
      {served ? (
        <>It edits the folder the waica CLI serves instead, above.</>
      ) : (
        <>
          To edit a real folder in it, start the editor on that folder: <code>npx @waica/cli my-game</code>. The
          demo works in any browser.
        </>
      )}
    </p>
  )
}

function ResumeCard({ name, onResume }: { name: string; onResume?: () => void }) {
  return (
    <button className="home-resume" onClick={onResume}>
      <span className="home-card-icon">⏵</span>
      <span className="home-resume-text">
        <strong>Continue “{name}”</strong>
        <span>Pick up where you left off — the browser asks to re-allow the folder.</span>
      </span>
    </button>
  )
}

/** The three ways in: a new project, an existing folder, or the in-memory demo. */
function HomeCards({
  canFS,
  busy,
  onCreate,
  onOpenFolder,
  onDemo,
}: {
  canFS: boolean
  busy: boolean
  onCreate: () => void
  onOpenFolder: () => void
  onDemo: () => void
}) {
  return (
    <div className="home-cards">
      <button className="home-card" onClick={onCreate} disabled={!canFS || busy}>
        <span className="home-card-icon">✨</span>
        <strong>Create project</strong>
        <span>Pick an archetype, a name and where to save it — Waica scaffolds a playable game inside.</span>
      </button>
      <button className="home-card" onClick={onOpenFolder} disabled={!canFS || busy}>
        <span className="home-card-icon">📂</span>
        <strong>Open project</strong>
        <span>A folder with a waica project (created here or with the MCP's create_project).</span>
      </button>
      <button className="home-card" onClick={onDemo} disabled={busy}>
        <span className="home-card-icon">🎮</span>
        <strong>Try the demo</strong>
        <span>The full editor with an in-memory project — without touching your disk.</span>
      </button>
    </div>
  )
}
