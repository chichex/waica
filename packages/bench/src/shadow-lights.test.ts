import { expect, it } from 'vitest'
import type { PageScenarioReport } from './results.ts'
import { shadowLightsSummary, type ShadowLightsReport } from './shadow-lights.ts'

const LIMITED: ShadowLightsReport = {
  maxLights: 2, firstFrameMs: 80, frameMs: [12, 11, 13], drawCalls: 400,
  turn: { frameMs: [12, 15, 12], programs: { before: 30, after: 30 } },
}

function report(shadowLights?: ShadowLightsReport): PageScenarioReport {
  return {
    scenario: 'indoor-room-1', backend: 'webgpu', renderer: 'WebGPU: amd rdna', frameMs: [24, 26, 25],
    counters: {
      drawCalls: 658, meshes: 0, visibleMeshes: 0, geometries: 0, materials: 0, textures: 0, textureSources: 0,
      entitiesSpawned: 0, entitiesDestroyed: 0, materialsCreated: 0, geometriesCreated: 0,
    },
    ...(shadowLights ? { shadowLights } : {}),
  }
}

it('reads as the frames without and with the limit, on the device that drew them, and what a turn cost', () => {
  expect(shadowLightsSummary(report(LIMITED))).toEqual([
    'indoor-room-1 at 1920x1080 on webgpu (WebGPU: amd rdna)',
    '  no limit:      median 25.00 ms, p95 26.00 ms, 658 draw calls',
    '  maxLights 2:   median 12.00 ms, p95 13.00 ms, 400 draw calls',
    '  first frame under the limit: 80.00 ms (it builds the shaders again)',
    '  a turn passes to another light: longest frame 15.00 ms, median 12.00 ms, programs 30 -> 30 (no shader built)',
  ])
})

it('says so when a turn built shaders, and when there was no turn to pass', () => {
  const built = { ...LIMITED, turn: { frameMs: [12], programs: { before: 30, after: 34 } } }
  expect(shadowLightsSummary(report(built)).at(-1)).toMatch(/programs 30 -> 34 \(SHADERS BUILT\)/)
  expect(shadowLightsSummary(report({ ...LIMITED, turn: null })).at(-1)).toMatch(/no light waits for a turn/)
  expect(() => shadowLightsSummary(report())).toThrow(/no --shadow-lights measurement/)
})
