// The Animator card's clip preview (issue #297): choosing one of the glb's
// clips plays it on the live Animator of the inspected entity, or of the prefab
// on its stage, in edit mode, over and over, one step per frame; "(none)" ends
// it. Like a blend card's slider, it writes nothing and shares the stage's one
// preview: starting it ends a blend's, and a blend's ends it.
import { useContext, useEffect, useEffectEvent, useState } from 'react'
import type { BlendPreviewRefusal } from '../viewport-blend-preview'
import { useInspectedAnimator } from './animator-clip-rows'
import { BlendPreviewContext, type BlendPreview } from './blend-preview'

/** What the stage answered a choice: the hint the row shows, and whether it stays on to ask again. */
const REFUSALS: Readonly<Record<BlendPreviewRefusal, { hint: string; retry: boolean }>> = {
  play: { hint: 'Preview runs in edit mode.', retry: false },
  // The model may load any moment: the next choice asks again.
  'not-loaded': { hint: 'No live Animator to preview on: its model has not loaded.', retry: true },
  'not-built': { hint: 'The stage was built before this clip: press Play and Stop to rebuild it, then preview.', retry: true },
}

/** Why the row cannot preview (null when it can), and whether it is off for now. */
function previewHint(preview: BlendPreview | null, refusal: BlendPreviewRefusal | null): { reason: string | null; disabled: boolean } {
  if (!preview) return { reason: 'No live view to preview in.', disabled: true }
  if (preview.unavailable) return { reason: preview.unavailable, disabled: true }
  if (refusal) return { reason: REFUSALS[refusal].hint, disabled: !REFUSALS[refusal].retry }
  return { reason: null, disabled: false }
}

/** The row, once the glb's clips are known; reset with every preview session. */
export function AnimatorClipPreviewRow() {
  const preview = useContext(BlendPreviewContext)
  const { glbClips } = useInspectedAnimator()
  if (!glbClips || glbClips.length === 0) return null
  return <ClipPreviewControl key={preview?.session ?? 'none'} preview={preview} clips={glbClips} />
}

function ClipPreviewControl({ preview, clips }: { preview: BlendPreview | null; clips: readonly string[] }) {
  const [refusal, setRefusal] = useState<BlendPreviewRefusal | null>(null)
  // The stage runs one preview: the select shows a clip only while that clip's is the one running.
  const playing = preview?.active != null && clips.includes(preview.active) ? preview.active : ''
  // Ending the session (unmount, a new key) ends the clip's preview, if it still runs.
  const stop = useEffectEvent(() => {
    if (playing) preview?.stop(playing)
  })
  useEffect(() => () => stop(), [])
  const { reason, disabled } = previewHint(preview, refusal)
  const choose = (clip: string): void => {
    if (!preview) return
    if (clip === '') {
      if (playing) preview.stop(playing)
      setRefusal(null)
      return
    }
    setRefusal(preview.start(clip))
  }
  return (
    <>
      <label className="ed-row">
        <span>preview clip</span>
        <select aria-label="Preview clip" value={playing} disabled={disabled} onChange={(e) => choose(e.target.value)}>
          <option value="">(none)</option>
          {clips.map((clip) => (
            <option key={clip} value={clip}>
              {clip}
            </option>
          ))}
        </select>
      </label>
      {reason && <div className="ed-hint">{reason}</div>}
    </>
  )
}
