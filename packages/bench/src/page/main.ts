import { SCENARIOS, type ScenarioName } from '../results.ts'
import { SHADOW_LIGHTS_VIEW } from '../shadow-lights.ts'
import './bench-global.ts'
import { runScenario } from './harness.ts'

const request = new URLSearchParams(location.search)

function requestedScenario(): ScenarioName {
  const name = request.get('scenario')
  const scenario = SCENARIOS.find((candidate) => candidate === name)
  if (!scenario) throw new Error(`bench: unknown scenario "${name ?? ''}"`)
  return scenario
}

/** The limit of `&shadow-lights`, on the larger canvas it is measured on; undefined without it. */
function requestedShadowLights(): number | undefined {
  const lights = request.get('shadow-lights')
  if (lights === null) return undefined
  const { width, height } = SHADOW_LIGHTS_VIEW
  const canvas = document.getElementById('game')
  if (canvas) Object.assign(canvas.style, { width: `${width}px`, height: `${height}px` })
  return Number(lights)
}

// One scenario per page load: the runner opens a fresh page for each, so
// no scenario inherits another's heap, caches or GL state. `&capture` keeps
// the last frame on the canvas for the runner's screenshot.
window.__waicaBench = {
  result: Promise.resolve().then(() => runScenario(requestedScenario(), { keepGame: request.has('capture'), shadowLights: requestedShadowLights() })),
}
