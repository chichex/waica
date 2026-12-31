import { DEPTH_OF_FIELD_DEFAULTS, DEPTH_OF_FIELD_MAX_RADIUS, type ScenePostJson } from '@waica/engine'
import { NumberRow, Switch } from './render-option-rows'

type DepthOfField = ScenePostJson['depthOfField']

export function DepthOfFieldOptions({ effect, onChange }: { effect: DepthOfField; onChange: (next: DepthOfField) => void }) {
  const radius = effect?.maxRadius ?? DEPTH_OF_FIELD_DEFAULTS.maxRadius
  const distance = effect?.focusDistance
  return (
    <>
      <Switch label="Depth of field" checked={!!effect} onToggle={(on) => onChange(on ? {} : undefined)}
        hint="Keeps the focus plane sharp and blurs what is nearer or farther away" />
      {effect && (
        <>
          <Switch label="Follow camera aim" checked={distance === undefined}
            onToggle={(on) => onChange(on ? { maxRadius: effect.maxRadius } : { ...effect, focusDistance: 10 })}
            hint="In Edit mode, the viewport camera’s aim is the preview reference. It does not change the scene camera." />
          {distance !== undefined && (
            <NumberRow label="Focus distance" value={distance} min={Number.MIN_VALUE} step={0.1}
              onValue={(focusDistance) => onChange({ ...effect, focusDistance })} />
          )}
          <NumberRow label="Maximum blur radius" value={radius} min={0} max={DEPTH_OF_FIELD_MAX_RADIUS} step={0.5}
            onValue={(maxRadius) => onChange({ ...effect, maxRadius })} />
          <div className="ed-hint">Focus distance is in world units and radius is in internal pixels. A radius of 0 shows no blur.</div>
        </>
      )}
    </>
  )
}
