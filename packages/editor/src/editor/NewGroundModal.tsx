import { useState } from 'react'
import { groundPngChoices, useGroundPngCheck } from './ground-images'
import { ProjectImagePicker } from './inspector/TextureControls'
import { ModalBackdrop } from './ModalBackdrop'
import { useEscapeKey } from './use-escape-key'
import type { ArtItem } from './use-project-art'

export function NewGroundModal({ art, onAdd, onCancel }: { art: ArtItem[]; onAdd: (heightmap: string) => void; onCancel: () => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  const choices = groundPngChoices(art)
  const image = choices.find((item) => item.uri === picked)
  const check = useGroundPngCheck(image?.url, 'heightmap')
  useEscapeKey(onCancel)
  return (
    <ModalBackdrop onDismiss={onCancel}>
      <div className="ed-modal" role="dialog" aria-modal="true" aria-label="New ground">
        <header className="ed-modal-head">New ground</header>
        <div className="ed-modal-body">
          <div className="ed-hint">Choose a height PNG already in the project.</div>
          <ProjectImagePicker art={choices} onPick={setPicked} />
          {image && <div className="ed-hint">{image.uri}{check.status === 'pending' && ' — Checking PNG…'}</div>}
          {check.status === 'invalid' && <div className="ed-hint" role="alert">{check.message}</div>}
        </div>
        <footer className="ed-modal-foot">
          <button className="ed-mini" onClick={onCancel}>Cancel</button>
          <button className="ed-primary" disabled={!image || check.status !== 'valid'} onClick={() => { if (image) onAdd(image.uri) }}>Create ground</button>
        </footer>
      </div>
    </ModalBackdrop>
  )
}
