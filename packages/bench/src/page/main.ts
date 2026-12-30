import { SCENARIOS, type ScenarioName } from '../results.ts'
import './bench-global.ts'
import { runScenario } from './harness.ts'

const request = new URLSearchParams(location.search)

function requestedScenario(): ScenarioName {
  const name = request.get('scenario')
  const scenario = SCENARIOS.find((candidate) => candidate === name)
  if (!scenario) throw new Error(`bench: unknown scenario "${name ?? ''}"`)
  return scenario
}

// One scenario per page load: the runner opens a fresh page for each, so
// no scenario inherits another's heap, caches or GL state. `&capture` keeps
// the last frame on the canvas for the runner's screenshot.
window.__waicaBench = { result: Promise.resolve().then(() => runScenario(requestedScenario(), { keepGame: request.has('capture') })) }
