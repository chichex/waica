// The Animator card's clip preview (issue #297): choosing one of the clips the
// editor read from its glbs plays it on the live Animator of the inspected entity, or of the prefab
// on its stage, in edit mode, over and over, one step per frame; "(none)" ends
// it. Like a blend card's slider, it writes nothing and shares the stage's one
// preview: starting it ends a blend's, and a blend's ends it. It shows only
// where a preview can run now: not in a 2D view, nor in play, where a blend
// card already says why.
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

/** The row, once some clip was read and the view can preview; reset with every preview session. */
export function AnimatorClipPreviewRow() {
  const preview = useContext(BlendPreviewContext)
  const { readClips } = useInspectedAnimator()
  if (!preview || preview.unavailable || readClips.length === 0) return null
  return <ClipPreviewControl key={preview.session} preview={preview} clips={readClips} />
}

function ClipPreviewControl({ preview, clips }: { preview: BlendPreview; clips: readonly string[] }) {
  const [refusal, setRefusal] = useState<BlendPreviewRefusal | null>(null)
  // The stage runs one preview: the select shows a clip only while that clip's is the one running.
  const playing = preview.active != null && clips.includes(preview.active) ? preview.active : ''
  // Ending the session (unmount, a new key) ends the clip's preview, if it still runs.
  const stop = useEffectEvent(() => {
    if (playing) preview.stop(playing)
  })
  useEffect(() => () => stop(), [])
  const reason = refusal ? REFUSALS[refusal].hint : null
  const disabled = refusal ? !REFUSALS[refusal].retry : false
  const choose = (clip: string): void => {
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
