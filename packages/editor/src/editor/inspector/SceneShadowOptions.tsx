import { useId, useState } from 'react'
import { MAX_SHADOW_LIGHTS, resolveSceneShadows, sceneShadowIssues, SHADOW_OVERRIDE_PARAMS, type SceneJson } from '@waica/engine'
import { NumberField } from '../NumberField'
import { ParamDiagnosticMessages } from '../StringListField'
import { useRejectedInput } from './use-rejected-input'

type RenderProp = (key: string, value: unknown) => void

function ShadowQualityRow({ value, issue, onValue }: {
  value: string
  issue?: string
  onValue: (value: string) => void
}) {
  const id = useId()
  return (
    <>
      <label className="ed-row">
        <span>Shadow quality</span>
        <select value={value} aria-invalid={!!issue || undefined} aria-describedby={issue ? id : undefined}
          onChange={(event) => onValue(event.target.value)}>
          {value === '' && <option value="" disabled>Invalid stored quality</option>}
          <option value="off">Off</option>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </select>
      </label>
      <ParamDiagnosticMessages id={id} diagnostics={issue ? [{ severity: 'error', message: issue }] : []} />
    </>
  )
}

const DISTANCE_RANGE = SHADOW_OVERRIDE_PARAMS.shadowMaxDistance

/** A distance typed, within its range; null for a text that is not one yet. */
function typedDistance(text: string): number | null {
  const parsed = Number.parseFloat(text)
  return Number.isFinite(parsed) ? Math.min(DISTANCE_RANGE.max, Math.max(DISTANCE_RANGE.min, parsed)) : null
}

interface ShadowNumberRowProps {
  label: string
  value: number | string
  issue?: string
  range: { min: number; max: number; step: number }
  placeholder?: string
  /** Commits what was typed, if it says something; false when the live game rejected it. */
  onText: (text: string) => boolean
}

function ShadowNumberRow({ label, value, issue, range, placeholder, onText }: ShadowNumberRowProps) {
  const id = useId()
  const { attach, revision, resetInput } = useRejectedInput()
  return (
    <div ref={attach}>
      <label className="ed-row">
        <span>{label}</span>
        <NumberField key={revision} value={value} min={range.min} max={range.max} step={range.step} placeholder={placeholder}
          aria-invalid={!!issue || undefined} aria-describedby={issue ? id : undefined}
          onChange={(text, badInput) => {
            // Drop the rejected keyboard draft, not the last committed setting.
            if (!badInput && !onText(text)) resetInput()
          }} />
      </label>
      <ParamDiagnosticMessages id={id} diagnostics={issue ? [{ severity: 'error', message: issue }] : []} />
    </div>
  )
}

const LIGHTS_RANGE = { min: 0, max: MAX_SHADOW_LIGHTS, step: 1 }

/** A limit typed, as the game would read it; undefined, no limit, for an empty field. */
function typedLights(text: string): number | undefined {
  return text.trim() === '' ? undefined : resolveSceneShadows({ maxLights: Number(text) }).maxLights
}

function storedNumber(block: object, field: string): number | undefined {
  const stored: unknown = Reflect.get(block, field)
  return typeof stored === 'number' && Number.isFinite(stored) ? stored : undefined
}

/** Display authored numbers as-is and diagnose invalid JSON instead of normalizing it on open. */
function sceneShadowFields(scene: SceneJson) {
  const block: unknown = scene.render?.shadows
  const authored = typeof block === 'object' && block !== null && !Array.isArray(block) ? block : {}
  const resolved = resolveSceneShadows(block)
  const issues = sceneShadowIssues(scene.render)
  const issueFor = (field: string): string | undefined => issues.find((issue) => issue.field === field || issue.field === 'render.shadows')?.message
  const qualityIssue = issueFor('render.shadows.quality')
  const distanceIssue = issueFor('render.shadows.maxDistance')
  const distance = storedNumber(authored, 'maxDistance') ?? (distanceIssue ? '' : resolved.maxDistance)
  const lights = storedNumber(authored, 'maxLights') ?? ''
  return { authored, resolved, qualityIssue, distanceIssue, distance, lightsIssue: issueFor('render.shadows.maxLights'), lights }
}

/** The block with one field changed, or without it when the value is undefined. */
function withField(block: object, field: string, value: unknown): Record<string, unknown> {
  return Object.fromEntries(Object.entries({ ...block, [field]: value }).filter(([, kept]) => kept !== undefined))
}

/** Scene shadow policy, kept separate from Ambient Light and per-light overrides. */
export function SceneShadowOptions({ scene, onRenderProp }: { scene: SceneJson; onRenderProp: RenderProp }) {
  const [rejected, setRejected] = useState<{ scene: SceneJson; field: string; message: string } | null>(null)
  const { authored, resolved, qualityIssue, distanceIssue, distance, lightsIssue, lights } = sceneShadowFields(scene)
  const setShadow = (field: string, value: unknown): boolean => {
    try {
      onRenderProp('shadows', withField(authored, field, value))
      setRejected(null)
      return true
    } catch (error) {
      setRejected({ scene, field, message: error instanceof Error ? error.message : String(error) })
      return false
    }
  }
  const issueFor = (field: string, storedIssue?: string): string | undefined =>
    [storedIssue, rejected?.scene === scene && rejected.field === field ? rejected.message : undefined].filter(Boolean).join(' ') || undefined
  return (
    <>
      <ShadowQualityRow value={qualityIssue ? '' : resolved.quality} issue={issueFor('quality', qualityIssue)}
        onValue={(quality) => setShadow('quality', quality)} />
      <div className="ed-hint">Off disables shadows without changing light overrides.</div>
      <ShadowNumberRow label="Scene shadow max distance" value={distance} issue={issueFor('maxDistance', distanceIssue)} range={DISTANCE_RANGE}
        onText={(text) => {
          const typed = typedDistance(text)
          return typed === null || setShadow('maxDistance', typed)
        }} />
      <div className="ed-hint">World units. Lights inherit this distance unless overridden.</div>
      <ShadowNumberRow label="Max lights" value={lights} issue={issueFor('maxLights', lightsIssue)} range={LIGHTS_RANGE} placeholder="No limit"
        onText={(text) => setShadow('maxLights', typedLights(text))} />
      <div className="ed-hint">Lights with a shadow at once, the Sun apart. Empty: all of them, as this viewport always shows.</div>
    </>
  )
}
