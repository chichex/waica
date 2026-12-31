import { afterEach, beforeAll, expect, it } from 'vitest'
import { fallbackEntriesFor } from './project-component-fallbacks.js'
import { cleanup, makeProject } from './test-helpers.js'
import { validateProject } from './validation.js'

// A checkout without built @waica dists compiles the package sources once per
// process before its first project-component load (project-component-fallbacks.ts).
// Paid here, bounded like the compile itself, so it never lands inside a test's
// own timeout — the same guard as server.test.ts (PR #149).
beforeAll(() => fallbackEntriesFor('project-component-runner.ts'), 120_000)

const roots: string[] = []
afterEach(async () => cleanup(...roots.splice(0)))

async function renderFindings(render: unknown): Promise<unknown[]> {
  const project = await makeProject({
    'src/scenes/main.scene.json': JSON.stringify({ waicaScene: 3, render, entities: [] }),
  })
  roots.push(project)
  const result = await validateProject(project)
  return result.findings.filter((finding) => finding.code === 'invalid-scene-render')
}

it('validate_project rejects each out-of-range lighting and post field with a field-specific error (CA-2)', async () => {
  const findings = await renderFindings({
    lighting: { ambient: { intensity: 2 } },
    post: { vignette: { intensity: 0.5, radius: -1 }, colorGrade: { contrast: 9 } },
  })
  expect(findings).toEqual([
    {
      severity: 'error',
      code: 'invalid-scene-render',
      message: 'render.lighting.ambient.intensity must be a number from 0 to 1; got 2.',
      file: 'src/scenes/main.scene.json',
      ref: 'render.lighting.ambient.intensity',
    },
    {
      severity: 'error',
      code: 'invalid-scene-render',
      message: 'render.post.vignette.radius must be a number from 0 to 1; got -1.',
      file: 'src/scenes/main.scene.json',
      ref: 'render.post.vignette.radius',
    },
    {
      severity: 'error',
      code: 'invalid-scene-render',
      message: 'render.post.colorGrade.contrast must be a number from 0 to 2; got 9.',
      file: 'src/scenes/main.scene.json',
      ref: 'render.post.colorGrade.contrast',
    },
  ])
})

it('validate_project accepts in-range lighting and post blocks (CA-2)', async () => {
  expect(await renderFindings({
    lighting: { ambient: { color: '#203040', intensity: 0.2 } },
    post: { vignette: { intensity: 0.4, radius: 0.5 }, colorGrade: { tint: '#ffeedd', saturation: 1.2 } },
  })).toEqual([])
})

it('validate_project rejects an out-of-range exposure and gamma, and accepts valid ones (issue #434)', async () => {
  expect(await renderFindings({ post: { exposure: 9, gamma: -1 } })).toEqual([
    {
      severity: 'error',
      code: 'invalid-scene-render',
      message: 'render.post.exposure must be a number from 0 to 8; got 9.',
      file: 'src/scenes/main.scene.json',
      ref: 'render.post.exposure',
    },
    {
      severity: 'error',
      code: 'invalid-scene-render',
      message: 'render.post.gamma must be a number from 0 to 4; got -1.',
      file: 'src/scenes/main.scene.json',
      ref: 'render.post.gamma',
    },
  ])
  expect(await renderFindings({ space: '3d', post: { hdr: true, exposure: 1.5, gamma: 1.2 } })).toEqual([])
})

it('validate_project rejects render.post.hdr in a 2D scene (issue #434)', async () => {
  expect(await renderFindings({ post: { hdr: true } })).toEqual([
    {
      severity: 'error',
      code: 'invalid-scene-render',
      message: 'render.post.hdr is a 3D option and has no meaning in a 2d scene.',
      file: 'src/scenes/main.scene.json',
      ref: 'render.post.hdr',
    },
  ])
})

it('validate_project rejects an out-of-range environment intensity and an environment in a 2D scene (issue #447)', async () => {
  const intensity = {
    severity: 'error',
    code: 'invalid-scene-render',
    message: 'render.lighting.environment.intensity must be a number from 0 to 4; got 5.',
    file: 'src/scenes/main.scene.json',
    ref: 'render.lighting.environment.intensity',
  }
  expect(await renderFindings({ space: '3d', lighting: { environment: { intensity: 5 } } })).toEqual([intensity])
  expect(await renderFindings({ lighting: { environment: {} } })).toEqual([
    {
      ...intensity,
      message: 'render.lighting.environment is a 3D option and has no meaning in a 2d scene.',
      ref: 'render.lighting.environment',
    },
  ])
  expect(await renderFindings({ space: '3d', lighting: { environment: { intensity: 4 } } })).toEqual([])
})

it.each([
  {
    wrong: 'an out-of-range field',
    render: { space: '3d', post: { hdr: true, bloom: { intensity: 9 } } },
    ref: 'render.post.bloom.intensity',
    message: 'render.post.bloom.intensity must be a number from 0 to 4; got 9.',
  },
  {
    wrong: 'a bloom without hdr: true',
    render: { space: '3d', post: { bloom: {} } },
    ref: 'render.post.bloom',
    message: 'render.post.bloom needs render.post.hdr: true; without it there is no light above white to spread.',
  },
  {
    wrong: 'a bloom in a 2D scene',
    render: { post: { bloom: {} } },
    ref: 'render.post.bloom',
    message: 'render.post.bloom is a 3D option and has no meaning in a 2d scene.',
  },
])('validate_project rejects $wrong (issue #442)', async ({ render, ref, message }) => {
  expect(await renderFindings(render)).toEqual([
    { severity: 'error', code: 'invalid-scene-render', message, file: 'src/scenes/main.scene.json', ref },
  ])
})

it('validate_project accepts a bloom in a 3D scene in high dynamic range (issue #442)', async () => {
  expect(await renderFindings({ space: '3d', post: { hdr: true, bloom: { radius: 0.2, threshold: 0 } } })).toEqual([])
})

it.each([
  {
    wrong: 'an out-of-range field of an ambient occlusion',
    render: { space: '3d', post: { ambientOcclusion: { radius: -1 } } },
    ref: 'render.post.ambientOcclusion.radius',
    message: 'render.post.ambientOcclusion.radius must be a number from 0 to 10; got -1.',
  },
  {
    wrong: 'an ambient occlusion in a 2D scene',
    render: { post: { ambientOcclusion: {} } },
    ref: 'render.post.ambientOcclusion',
    message: 'render.post.ambientOcclusion is a 3D option and has no meaning in a 2d scene.',
  },
])('validate_project rejects $wrong (issue #451)', async ({ render, ref, message }) => {
  expect(await renderFindings(render)).toEqual([
    { severity: 'error', code: 'invalid-scene-render', message, file: 'src/scenes/main.scene.json', ref },
  ])
})

it('validate_project accepts an ambient occlusion in a 3D scene, empty or whole (issue #451)', async () => {
  expect(await renderFindings({ space: '3d', post: { ambientOcclusion: {} } })).toEqual([])
  expect(await renderFindings({ space: '3d', post: { ambientOcclusion: { intensity: 2, radius: 0.25 } } })).toEqual([])
})

it.each([
  {
    wrong: 'an out-of-range density of a fog',
    render: { space: '3d', lighting: { fog: { kind: 'exponential', density: 2 } } },
    ref: 'render.lighting.fog.density',
    message: 'render.lighting.fog.density must be a number from 0 to 1; got 2.',
  },
  {
    wrong: 'a fog that starts past where the default is full',
    render: { space: '3d', lighting: { fog: { near: 150 } } },
    ref: 'render.lighting.fog.far',
    message: 'render.lighting.fog.far must be greater than near; got far 100 (the default) and near 150.',
  },
  {
    wrong: 'a fog in a 2D scene',
    render: { lighting: { fog: {} } },
    ref: 'render.lighting.fog',
    message: 'render.lighting.fog is a 3D option and has no meaning in a 2d scene.',
  },
])('validate_project rejects $wrong (issue #476)', async ({ render, ref, message }) => {
  expect(await renderFindings(render)).toEqual([
    { severity: 'error', code: 'invalid-scene-render', message, file: 'src/scenes/main.scene.json', ref },
  ])
})

it('validate_project accepts a fog in a 3D scene, empty or whole (issue #476)', async () => {
  for (const fog of [{}, { kind: 'linear', color: '#203040', near: 5, far: 60 }, { kind: 'exponential', density: 0.1 }]) {
    expect(await renderFindings({ space: '3d', lighting: { fog } })).toEqual([])
  }
})

/** Paths nothing is at: only `missing-texture` looks for the files. */
const FACES = ['px.png', 'nx.png', 'py.png', 'ny.png', 'pz.png', 'nz.png']

it.each([
  {
    wrong: 'an out-of-range intensity of a sky',
    render: { space: '3d', lighting: { sky: { image: 'night.png', intensity: 5 } } },
    ref: 'render.lighting.sky.intensity',
    message: 'render.lighting.sky.intensity must be a number from 0 to 4; got 5.',
  },
  {
    wrong: 'a sky with five faces',
    render: { space: '3d', lighting: { sky: { faces: FACES.slice(1) } } },
    ref: 'render.lighting.sky.faces',
    message: 'render.lighting.sky.faces must be a list of six images, in the order +x, -x, +y, -y, +z, -z; got 5.',
  },
  {
    wrong: 'a sky in a 2D scene',
    render: { lighting: { sky: { image: 'night.png' } } },
    ref: 'render.lighting.sky',
    message: 'render.lighting.sky is a 3D option and has no meaning in a 2d scene.',
  },
])('validate_project rejects $wrong (issue #481)', async ({ render, ref, message }) => {
  expect(await renderFindings(render)).toEqual([
    { severity: 'error', code: 'invalid-scene-render', message, file: 'src/scenes/main.scene.json', ref },
  ])
})

it('validate_project accepts a sky in a 3D scene, from an image or from six (issue #481)', async () => {
  for (const sky of [{ image: 'night.png' }, { faces: FACES, rotation: -90, intensity: 0.5 }]) {
    expect(await renderFindings({ space: '3d', lighting: { sky } })).toEqual([])
  }
})

it.each([
  { render: { post: { depthOfField: {} } }, ref: 'render.post.depthOfField' },
  { render: { space: '3d', post: { depthOfField: [] } }, ref: 'render.post.depthOfField' },
  ...[0, -5, '6', null, { toString: null }].map((focusDistance) => ({
    render: { space: '3d', post: { depthOfField: { focusDistance } } }, ref: 'render.post.depthOfField.focusDistance',
  })),
  ...[-1, 13, '6', { toString: null }].map((maxRadius) => ({
    render: { space: '3d', post: { depthOfField: { maxRadius } } }, ref: 'render.post.depthOfField.maxRadius',
  })),
])('validate_project rejects invalid depth of field at $ref', async ({ render, ref }) => {
  expect(await renderFindings(render)).toMatchObject([
    { severity: 'error', code: 'invalid-scene-render', file: 'src/scenes/main.scene.json', ref },
  ])
})

it('validate_project accepts following and fixed depth of field in 3D', async () => {
  expect(await renderFindings({ space: '3d', post: { depthOfField: {} } })).toEqual([])
  expect(await renderFindings({ space: '3d', post: { depthOfField: { focusDistance: 3, maxRadius: 0 } } })).toEqual([])
})

it('validate_project rejects a render.pixelPerfect that is not a boolean, and accepts true (ADR 0040)', async () => {
  expect(await renderFindings({ pixelPerfect: 'yes' })).toEqual([
    {
      severity: 'error',
      code: 'invalid-scene-render',
      message: 'render.pixelPerfect must be true or false; got "yes".',
      file: 'src/scenes/main.scene.json',
      ref: 'render.pixelPerfect',
    },
  ])
  expect(await renderFindings({ pixelPerfect: true })).toEqual([])
})
