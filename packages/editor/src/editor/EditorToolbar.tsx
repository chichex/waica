import type { ProjectFS, StorageMode } from '../fs/project-fs'
import { reportRejection } from '../report-rejection'
import type { EditorCore } from './editor-commits'
import { sceneLabel } from './icons'
import { play, stop } from './play-session'
import type { SaveState } from './use-persistence'

const SAVE_LABELS: Record<SaveState, string> = {
  saved: 'saved ✓',
  saving: 'saving…',
  error: 'error ✗',
}

/** What the toolbar's chip says for each Storage Mode (ADR 0048): where every save goes. */
export const STORAGE_MODE_LABELS: Record<StorageMode, string> = {
  picked: 'your folder',
  served: 'folder via waica CLI',
  memory: 'in-memory demo',
}

function storageModeDetail(fs: Pick<ProjectFS, 'kind' | 'diskPath'>): string {
  switch (fs.kind) {
    case 'picked':
      return "Saved to the folder you picked, through the browser's File System Access API."
    case 'served':
      return `Saved to ${fs.diskPath ?? 'the folder'} by the waica CLI that serves this page: keep it running.`
    case 'memory':
      return 'Nothing is saved to disk: closing the tab loses this project.'
  }
}

/** Where the open project's files live: the toolbar's chip, with the details on hover. */
function StorageModeChip({ fs }: { fs: Pick<ProjectFS, 'kind' | 'diskPath'> }) {
  return (
    <em className={`ed-mode-chip is-${fs.kind}`} title={storageModeDetail(fs)}>
      {STORAGE_MODE_LABELS[fs.kind]}
    </em>
  )
}

/** The top bar: project name, the scene to play, Play/Stop, save status and the way out. */
export function EditorToolbar({ core, onClose }: { core: EditorCore; onClose: () => void }) {
  const { fs } = core
  const { scene } = core.scenes
  const { mode } = core.view
  const { saveState } = core.persistence
  return (
    <header className="ed-toolbar">
      <span className="ed-brand">🐕 waica</span>
      <span className="ed-project">
        {fs.name}
        <StorageModeChip fs={fs} />
      </span>
      <span className="ed-spacer" />
      <ScenePicker core={core} />
      <button className="ed-mini" onClick={() => core.modals.exporting[1](true)}>
        Export
      </button>
      <button
        className={`ed-play ${mode === 'play' ? 'is-on' : ''}`}
        disabled={!scene}
        onClick={(e) => {
          // Drop focus so Space (jump) doesn't re-trigger the button.
          e.currentTarget.blur()
          if (mode === 'edit') reportRejection(play(core), 'play')
          else stop(core)
        }}
      >
        {mode === 'edit' ? '▶ Play' : '⏹ Stop'}
      </button>
      <span className={`ed-save is-${saveState}`}>{SAVE_LABELS[saveState]}</span>
      <button className="ed-mini" onClick={onClose}>
        ← projects
      </button>
    </header>
  )
}

/** The scene to open and play; locked while a run is in progress. */
function ScenePicker({ core }: { core: EditorCore }) {
  const { openScenePath } = core.scenes
  const [scenePaths] = core.library.scenePaths
  return (
    <select
      className="ed-scene-select"
      title="Scene to play"
      value={openScenePath ?? ''}
      disabled={core.view.mode === 'play' || scenePaths.length === 0}
      onChange={(e) => core.view.openView({ kind: 'scene', path: e.target.value })}
    >
      {!openScenePath && (
        <option value="" disabled>
          scene…
        </option>
      )}
      {scenePaths.map((path) => (
        <option key={path} value={path}>
          {sceneLabel(path)}
        </option>
      ))}
    </select>
  )
}
