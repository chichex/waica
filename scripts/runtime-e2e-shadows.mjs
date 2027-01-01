// Issue #203 CA-17/18, issue #204 CA-15 and issues #458, #482, #487, #490 and #491. No blank-frame exception: each backend owes positive pixels.
import { copiesMatchModels, disabledFlags, farCamera, heightmapShadows, independentReceivers, isolatedLight, limitedLights, liveSunFilter, localLightRange, movingCaster, paintedHeightmapShadows, spotWideRange, staticGltf, versionsByDistance, windyPosts } from './runtime-e2e-shadows-cases.mjs'
import { animatedGltf } from './runtime-e2e-shadows-animation.mjs'
import { stillCasters } from './runtime-e2e-shadows-still.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

async function runCases(context) {
  const results = {}
  const failures = []
  const cases = [
    ['sun', () => isolatedLight(context, 'sun')], ['point', () => isolatedLight(context, 'point')], ['spot', () => isolatedLight(context, 'spot')],
    ['sunFilterLive', () => liveSunFilter(context)],
    ['pointFast', () => isolatedLight(context, 'point', { filter: 'fast' })],
    ['spotFastShared', () => isolatedLight(context, 'spot', { filter: 'fast', maxLights: 1 })],
    ['sunFlags', () => disabledFlags(context, 'sun')], ['pointFlags', () => disabledFlags(context, 'point')], ['spotFlags', () => disabledFlags(context, 'spot')],
    ['spotWideRange', () => spotWideRange(context)], ['limitedLights', () => limitedLights(context)],
    ['receivers', () => independentReceivers(context)], ['moving', () => movingCaster(context)],
    ['camera', () => farCamera(context)], ['gltf', () => staticGltf(context)], ['animated', () => animatedGltf(context)],
    ['copies', () => copiesMatchModels(context)], ['versions', () => versionsByDistance(context)],
    ['wind', () => windyPosts(context)],
    ['still', () => stillCasters(context)],
    ['localLightRange', () => localLightRange(context)],
    ['heightmap', () => heightmapShadows(context)],
    ['paintedHeightmap', () => paintedHeightmapShadows(context)],
  ]
  for (const [name, exercise] of cases) {
    // Without a requested backend, the preceding cases detect it on their first start.
    if (name === 'heightmap' && context.renderBackend !== 'webgl2') continue
    try { results[name] = await exercise() } catch (error) {
      failures.push(new Error(`${name}: ${error.message}`, { cause: error }))
    }
  }
  const run = promisify(execFile)
  const { stdout: commit } = await run('git', ['rev-parse', 'HEAD'], { cwd: context.root })
  const { stdout: changes } = await run('git', ['status', '--porcelain'], { cwd: context.root })
  const report = { backend: context.renderBackend, browser: context.chrome.version, commit: commit.trim(), dirty: changes.length > 0, ...results }
  console.log(`waica shadow e2e: ${JSON.stringify({ ...report, failures: failures.map((error) => error.message) })}`)
  if (failures.length) throw new AggregateError(failures, `${failures.length} shadow cases failed: ${failures.map((error) => error.message).join('\n')}`)
  return report
}

export async function runShadowLeg(options) {
  const { helpers, playwright, chrome } = options
  const project = await helpers.makeDemoProject({ ...options, archetype: 'third-person', name: 'waica-shadows' })
  const inspector = await helpers.openPngInspector(playwright, chrome.executablePath)
  const context = { ...options, project, inspector }
  try {
    return { shadows: await runCases(context) }
  } finally {
    await inspector.close()
  }
}
