import assert from 'node:assert/strict'
import { copyFile } from 'node:fs/promises'
import path from 'node:path'
import { capturePair, captureShadow } from './runtime-e2e-shadows-capture.mjs'
import { COPIES_POINTS, copiesScene, FRAME, LIGHT_TYPES, LIGHTER_FILE, LIMITED_POINTS, limitedScene, localRangeRoom, model, POINTS, POSTS, propsOf, shadowScene, SPOT, SPOT_POINTS, SUN_POINTS, TWO_MATERIALS, UNSEEN_COPIES, VERSION_POINTS, versionsScene, WIND_FRAMES, WIND_POINTS, windScene } from './runtime-e2e-shadows-fixtures.mjs'
import { heightmapScene, HILL_POINTS, PAINT_POINTS, texturedHeightmapScene, writeHeightmapFixture, writePaintedHeightmapFixture } from './runtime-e2e-heightmap-fixture.mjs'
import { assertHillPixels, assertReceiverPair, assertUnshadowed, pixelsApart } from './runtime-e2e-shadows-pixels.mjs'

/** Two pixels are the same up to this difference per channel, and two images while at most this many pixels are not: the edges, which the GPU places by other sums for a copy. A crate or its shadow alone covers over 1,000. */
const SAME = { apart: 12, pixels: 600 }

function lightOf(capture, kind) {
  const { lighting } = capture.snapshot
  assert.equal(lighting.lights.length, 0, 'the fixture has no 2D lighting')
  assert.equal(lighting.sun.length, kind === 'sun' ? 1 : 0, 'Sun must be isolated')
  assert.equal(lighting.pointLights.length, kind === 'point' ? 1 : 0, 'PointLight must be isolated')
  assert.equal(lighting.spotLights.length, kind === 'spot' ? 1 : 0, 'SpotLight must be isolated')
  return { sun: lighting.sun, point: lighting.pointLights, spot: lighting.spotLights }[kind][0]
}

/**
 * Issue #204 CA-6/CA-15, on the opaque Plate (1.5 along the axis, inside the
 * shadow range) and the Ground (5 along it, outside the range but inside
 * `distance` 9). The `beyond` point lies in the Caster's geometric shadow and
 * must stay lit; `outside` lies past the cone and must stay dark, On and Off.
 */
function assertSpotRange(on, off, light) {
  assert.equal(light.distance, SPOT.distance, 'the shadow range must not shorten physical light attenuation')
  assert.equal(light.shadows.maxDistance, SPOT.range)
  assert.equal(light.angle, SPOT.angle)
  assert.deepEqual(light.direction, SPOT.direction)
  assert.deepEqual(light.position, SPOT.position)
  const beyondDelta = assertUnshadowed(on, off, 'beyond')
  const outsideDelta = assertUnshadowed(on, off, 'outside')
  assert.ok(off.samples.beyond.brightness >= 80, `beyond the range the cone must still light the Ground; ${JSON.stringify(off.samples)}`)
  assert.ok(off.samples.outside.brightness <= off.samples.beyond.brightness - 40, `past the cone the Ground must stay dark, far below the lit Ground; ${JSON.stringify(off.samples)}`)
  assert.ok(off.samples.outside.brightness <= 80, `past the cone only the ambient light may reach the Ground; ${JSON.stringify(off.samples)}`)
  return { beyondDelta, outsideDelta, range: { physicalDistance: light.distance, shadowDistance: light.shadows.maxDistance, plateDepth: SPOT.plateDepth, groundDepth: SPOT.groundDepth } }
}

export async function isolatedLight(context, kind, shadows = {}) {
  const points = POINTS[kind]
  const scene = shadowScene(kind)
  Object.assign(scene.render.shadows, shadows)
  const variant = shadows.filter ? `${kind}-${shadows.filter}${shadows.maxLights ? '-shared' : ''}` : kind
  const { on: [on], off: [off] } = await capturePair(context, { scene, points, variant })
  assert.equal(on.snapshot.lighting.shadows.filter, shadows.filter ?? 'soft')
  assert.equal(on.snapshot.lighting.shadows.maxLights, shadows.maxLights)
  const enabled = lightOf(on, kind)
  const disabled = lightOf(off, kind)
  assert.equal(enabled.shadows.enabled, true)
  assert.equal(enabled.shadows.casting, true)
  assert.equal(disabled.shadows.enabled, false, 'global Off must dominate explicit per-light true')
  assert.equal(disabled.shadows.requested.castShadows, true, 'Off must retain the per-light request')
  assert.equal(enabled.intensity, disabled.intensity, 'Off must preserve direct illumination')
  const result = assertReceiverPair(on, off)
  if (kind === 'point') {
    const controlDistance = Math.hypot(1.5, 1, 1.5)
    assert.equal(enabled.distance, 9, 'the shadow range must not shorten physical light attenuation')
    assert.equal(enabled.shadows.maxDistance, 2)
    assert.ok(controlDistance > 2 && controlDistance < 9, 'the diagonal control must be outside the Euclidean shadow radius but still lit')
    result.radialRange = { physicalDistance: enabled.distance, shadowDistance: enabled.shadows.maxDistance, controlDistance }
  }
  if (kind === 'spot') Object.assign(result, assertSpotRange(on, off, enabled))
  return result
}

/** Same Run Session and already-drawn receiver throughout: only the sampling of its shadow changes. */
export async function liveSunFilter(context) {
  const scene = shadowScene('sun')
  Object.assign(propsOf(scene, 'Light', 'Sun'), { shadowMapSize: 256, shadowRadius: 8 })
  scene.entities.push({ name: 'Filter', components: [{ type: 'ShadowFilterSwitch' }] })
  // The Sun projects the caster's top corner to (2, 0, 2); its x=2 edge falls across this patch.
  const points = { ...SUN_POINTS, edge: [2, 0, 1.5] }
  const { on: [soft, fast, restored], off } = await capturePair(context, {
    scene, points, variant: 'sun-filter-live', frames: [FRAME, FRAME + 1, FRAME + 2],
  })
  assert.deepEqual([soft, fast, restored].map(({ snapshot }) => snapshot.lighting.shadows.filter), ['soft', 'fast', 'soft'])
  for (const capture of [fast, restored]) {
    assert.deepEqual(capture.snapshot.view, soft.snapshot.view, 'changing filter must leave the camera fixed')
    assert.deepEqual(capture.snapshot.entities.map(({ transform }) => transform), soft.snapshot.entities.map(({ transform }) => transform))
  }
  const { x, y } = fast.samples.edge
  const edge = await context.inspector.evaluate(pixelsApart, {
    left: soft.image, right: fast.image, apart: 10, region: { x: x - 12, y: y - 12, width: 25, height: 25 },
  })
  assert.ok(edge.count >= 4, `fast must change the already-rendered Soft edge: ${JSON.stringify(edge)}`)
  const back = await context.inspector.evaluate(pixelsApart, { left: soft.image, right: restored.image, apart: 0 })
  assert.equal(back.count, 0, `restoring Soft must restore the original static frame: ${JSON.stringify(back)}`)
  return { ...assertReceiverPair(fast, off[1]), edge, soft: soft.filename, restored: restored.filename }
}

/**
 * Issue #204 CA-6 counter-proof: widen the shadow range past the Ground (still
 * inside `distance` 9) and the very `beyond` point that stayed lit darkens. The
 * lit result of the range case is then the range's doing, not the fixture's.
 */
export async function spotWideRange(context) {
  const scene = shadowScene('spot')
  const wide = SPOT.groundDepth + 3
  propsOf(scene, 'Light', 'SpotLight').shadowMaxDistance = wide
  const { on: [on], off: [off] } = await capturePair(context, { scene, points: SPOT_POINTS, variant: 'spot-wide-range' })
  const enabled = lightOf(on, 'spot')
  assert.equal(enabled.shadows.maxDistance, wide)
  assert.equal(enabled.distance, SPOT.distance)
  const beyond = assertReceiverPair(on, off, 'beyond')
  const plate = assertReceiverPair(on, off)
  assertUnshadowed(on, off, 'outside')
  return { beyondDarkening: beyond.darkening, plateDarkening: plate.darkening, controlDelta: plate.controlDelta, shadowDistance: wide, on: on.samples, off: off.samples, screenshots: [on.filename, off.filename] }
}

/** The near light keeps its shadow and the far one loses it, while both still light the ground around them. */
function assertOneShadow(on, off) {
  const { pointLights } = on.snapshot.lighting
  assert.deepEqual(pointLights.map(({ entity, shadows }) => [entity, shadows.enabled, shadows.casting]), [['Far Light', true, false], ['Light', true, true]], 'both lights may cast, and only the near one does')
  assert.equal(on.snapshot.lighting.shadows.maxLights, 1)
  const near = assertReceiverPair(on, off, 'near')
  const farDelta = assertUnshadowed(on, off, 'far')
  const farControlDelta = assertUnshadowed(on, off, 'farControl')
  assert.ok(on.samples.farControl.brightness >= 80, `${on.variant}: the light without a shadow must still light the ground; ${JSON.stringify(on.samples)}`)
  return { darkening: near.darkening, controlDelta: near.controlDelta, farDelta, farControlDelta, on: on.samples, screenshots: near.screenshots }
}

/**
 * Issue #458: `maxLights: 1` in the scene, and set live over a scene whose
 * shaders were already built without it. Without the limit the far light does
 * cast: what it loses is the limit's doing, not the fixture's.
 */
export async function limitedLights(context) {
  const points = LIMITED_POINTS
  const { on: [limited], off: [off] } = await capturePair(context, { scene: limitedScene({ maxLights: 1 }), points, variant: 'limited-lights' })
  const [all] = await captureShadow(context, { scene: limitedScene(), points, variant: 'limited-lights-without' })
  const live = limitedScene()
  live.entities.push({ name: 'Limit', components: [{ type: 'ShadowLimit' }] })
  const [set] = await captureShadow(context, { scene: live, points, variant: 'limited-lights-live' })
  return {
    unlimited: [assertReceiverPair(all, off, 'near').darkening, assertReceiverPair(all, off, 'far').darkening],
    scene: assertOneShadow(limited, off), live: assertOneShadow(set, off),
  }
}

export async function disabledFlags(context, kind) {
  const points = POINTS[kind]
  const results = {}
  for (const [name, entity, type, flag] of [
    ['caster-disabled', 'Caster', 'Model', 'castShadows'],
    ['light-disabled', 'Light', LIGHT_TYPES[kind], 'castShadows'],
  ]) {
    const scene = shadowScene(kind)
    propsOf(scene, entity, type)[flag] = false
    const { on: [on], off: [off] } = await capturePair(context, { scene, points, variant: `${kind}-${name}` })
    const delta = assertUnshadowed(on, off)
    assertUnshadowed(on, off, 'control')
    assert.equal(lightOf(on, kind).shadows.enabled, name !== 'light-disabled')
    assert.equal(lightOf(on, kind).intensity, lightOf(off, kind).intensity)
    results[name] = { delta, on: on.samples, off: off.samples, screenshots: [on.filename, off.filename] }
  }
  return results
}

export async function independentReceivers(context) {
  const scene = shadowScene()
  propsOf(scene, 'Ground').receiveShadows = false
  // A separate, slightly raised receiver retains its own shadow participation.
  scene.entities.push(model('OtherGround', [4, 0.01, 0], { shape: 'plane', size: 4, castShadows: false }))
  scene.entities.push(model('OtherCaster', [4, 1, 0], { shape: 'box', size: 2 }))
  const points = { ...SUN_POINTS, other: [5.5, 0.01, 1.5] }
  const { on: [on], off: [off] } = await capturePair(context, { scene, points, variant: 'receive-disabled' })
  const disabledDelta = assertUnshadowed(on, off)
  const other = assertReceiverPair(on, off, 'other')
  return { disabledDelta, other }
}

export async function movingCaster(context) {
  const scene = shadowScene()
  const caster = scene.entities.find((entity) => entity.name === 'Caster')
  caster.position[0] = -FRAME * 4 / 60
  caster.components.push({ type: 'ShadowMover' })
  const points = { ...SUN_POINTS, moved: [5.5, 0, 1.5] }
  const { on, off } = await capturePair(context, { scene, points, variant: 'moving-caster', frames: [FRAME, FRAME + 60] })
  const position = (capture) => capture.snapshot.entities.find((entity) => entity.name === 'Caster').transform.position.x
  assert.ok(Math.abs(position(on[0])) < 1e-6, 'frame 13 pins the caster at x=0')
  assert.ok(Math.abs(position(on[1]) - 4) < 1e-6, '60 Simulation Steps move the caster to x=4')
  const before = assertReceiverPair(on[0], off[0])
  const after = assertReceiverPair(on[1], off[1], 'moved')
  assertUnshadowed(on[0], off[0], 'moved')
  assertUnshadowed(on[1], off[1])
  return { before, after, positions: [position(on[0]), position(on[1])] }
}

export async function farCamera(context) {
  const scene = shadowScene()
  for (const name of ['Ground', 'Caster']) {
    const entity = scene.entities.find((candidate) => candidate.name === name)
    entity.position[0] += 500
    entity.position[2] += 500
  }
  // Authored position/target and the Sun remain at the origin. The active
  // orbit camera follows its target through a 500-unit teleport before capture.
  scene.camera = { kind: 'perspective', follow: 'Anchor', pitch: 30, distance: 12, lookHeight: 0, fov: 50 }
  scene.entities.push({ name: 'Anchor', position: [0, 0, 0], components: [{ type: 'ShadowTeleport' }] })
  const points = Object.fromEntries(Object.entries(SUN_POINTS).map(([name, [x, y, z]]) => [name, [x + 500, y, z + 500]]))
  const { on: [on], off: [off] } = await capturePair(context, { scene, points, variant: 'sun-follow-far-camera' })
  assert.ok(Math.abs(on.initialView.position[0]) < 20, 'the camera must start near the origin')
  assert.ok(on.snapshot.view.position[0] >= 500 && on.snapshot.view.position[2] >= 500, 'the active camera must follow the teleported target far from origin')
  assert.deepEqual(on.snapshot.entities.find((entity) => entity.name === 'Light').transform.position, { x: 0, y: 0, z: 0 }, 'Sun entity position must not anchor its coverage')
  return { ...assertReceiverPair(on, off), view: on.snapshot.view, initialView: on.initialView }
}

/**
 * Issue #482: the copies of a two-material glb and of a box, turned and
 * stretched, are the picture of the same Models drawn one by one, in a fog and
 * with two lights that draw their shadow maps in the same frame. What the
 * camera does not see is not drawn, and its shadow still falls in the frame.
 */
export async function copiesMatchModels(context) {
  await copyFile(path.join(context.root, 'packages/bench/night-forest/src/art/tree.glb'), path.join(context.project, TWO_MATERIALS))
  const points = COPIES_POINTS
  const { on: [copies], off: [off] } = await capturePair(context, { scene: copiesScene(true), points, variant: 'copies' })
  const [models] = await captureShadow(context, { scene: copiesScene(false), points, variant: 'copies-one-by-one' })
  const countOf = (name) => copies.snapshot.entities.find((entity) => entity.name === name).components[0].state.copyCount
  assert.deepEqual([countOf('Trees'), countOf('Crates')], Array(2).fill({ total: 3 + UNSEEN_COPIES, drawn: 2 }), 'the camera must leave out the copies it does not see')
  const offscreen = assertReceiverPair(copies, off, 'offscreen')
  const lampDarkening = off.samples.lamp.brightness - copies.samples.lamp.brightness
  assert.ok(lampDarkening >= 6, `the PointLight must draw the shadow of a copy too; ${JSON.stringify({ lampDarkening, on: copies.samples, off: off.samples })}`)
  const compared = await context.inspector.evaluate(pixelsApart, { left: copies.image, right: models.image, apart: SAME.apart })
  assert.ok(compared.count <= SAME.pixels, `copies must look like the same Models one by one; ${JSON.stringify({ ...compared, copies: copies.samples, models: models.samples })}`)
  return { offscreen: offscreen.darkening, lampDarkening, compared, screenshots: [copies.filename, models.filename, off.filename] }
}

/**
 * Issue #487: a near and a far copy of one file draw different versions of it,
 * a Model with no copies draws the lighter one too, and a copy past the draw
 * distance is not there. The picture is the one of a Model for each piece, of
 * the file it has to draw, and not the one of the same scene with no versions.
 * Each casts the shadow of what it draws.
 */
export async function versionsByDistance(context) {
  const art = path.join(context.root, 'packages/bench/night-forest/src/art')
  await copyFile(path.join(art, 'tree.glb'), path.join(context.project, TWO_MATERIALS))
  await copyFile(path.join(art, 'rock.glb'), path.join(context.project, LIGHTER_FILE))
  const points = VERSION_POINTS
  const { on: [versions], off: [off] } = await capturePair(context, { scene: versionsScene('versions'), points, variant: 'versions' })
  const [expected] = await captureShadow(context, { scene: versionsScene('expected'), points, variant: 'versions-one-by-one' })
  const [whole] = await captureShadow(context, { scene: versionsScene('whole'), points, variant: 'versions-none' })
  const drawnBy = (name) => versions.snapshot.entities.find((entity) => entity.name === name).components[0].state.drawnVersion
  assert.deepEqual([drawnBy('Copies'), drawnBy('Alone')], [{ versions: [1, 1], none: 1 }, 1], 'each piece must have the version of its distance')
  const darkening = Object.fromEntries(['near', 'far', 'alone'].map((name) => [name, assertReceiverPair(versions, off, name).darkening]))
  const apartFrom = (other) => context.inspector.evaluate(pixelsApart, { left: versions.image, right: other.image, apart: SAME.apart })
  const [same, changed] = [await apartFrom(expected), await apartFrom(whole)]
  assert.ok(same.count <= SAME.pixels, `each piece must look like a Model of the file it draws; ${JSON.stringify(same)}`)
  assert.ok(changed.count >= 3 * SAME.pixels, `the far pieces must not look like the whole file; ${JSON.stringify(changed)}`)
  return { darkening, same, changed, screenshots: [versions.filename, expected.filename, whole.filename, off.filename] }
}

/**
 * Issue #490: between two instants the top of a Model in the wind is somewhere else and its base is not, and so does its
 * shadow, for a Model alone and for copies. Where each top has to be is worked out in the world, so one that leaned by its
 * own turn or its own scale would not be there.
 */
export async function windyPosts(context) {
  const { on, off } = await capturePair(context, { scene: windScene(), points: WIND_POINTS, variant: 'wind', frames: WIND_FRAMES })
  const isPost = ({ samples }, name) => samples[name].rgb[0] - samples[name].rgb[1] >= 40
  const shadows = {}
  for (const post of Object.keys(POSTS)) {
    const drawn = Object.fromEntries(['Base', 'Here', 'There'].map((part) => [part, on.map((capture) => isPost(capture, `${post}${part}`))]))
    assert.deepEqual(drawn, { Base: [true, true], Here: [true, false], There: [false, true] }, `the ${post} post must stand still at its base and lean by the wind at its top; ${JSON.stringify(on.map(({ samples }) => samples))}`)
    // The base of the shadow is there at both instants. A post leans whole, so low down its shadow still goes a little to each side: how dark its edge is may change.
    shadows[post] = [['ShadowBase', 0], ['ShadowBase', 1], ['ShadowHere', 0], ['ShadowThere', 1]].map(([part, at]) => assertReceiverPair(on[at], off[at], `${post}${part}`).darkening)
    assertUnshadowed(on[1], off[1], `${post}ShadowHere`)
    assertUnshadowed(on[0], off[0], `${post}ShadowThere`)
  }
  return { shadows, screenshots: on.map(({ filename }) => filename) }
}

/** Only rounding may differ when the same room is drawn with the native and optimized shaders. */
export async function localLightRange(context) {
  const results = {}
  for (const post of [false, true]) {
    const mode = post ? 'post' : 'direct'
    const room = { scene: localRangeRoom({ post }), points: {} }
    const [range] = await captureShadow(context, { ...room, variant: `local-range-${mode}` })
    const [native] = await captureShadow(context, { ...room, variant: `local-range-${mode}-native`, nativeRange: true })
    assert.deepEqual(range.snapshot.view, native.snapshot.view)
    assert.deepEqual(range.snapshot.time, native.snapshot.time)
    for (const [capture, expected] of [[range, 'range'], [native, 'native']]) {
      const diagnostics = capture.snapshot.entities.find(({ name }) => name === 'Diagnostics').components[0].state
      assert.deepEqual(diagnostics.lightDraws, { 'Range Gloss': expected, 'Range Dust': expected }, `${mode}: the glossy model and lit particles must draw with the ${expected} shader`)
      assert.ok(capture.snapshot.lighting.pointLights.find(({ entity }) => entity === 'Light').shadows.casting, 'the room must draw the shadowed light')
    }
    const compare = (apart) => context.inspector.evaluate(pixelsApart, { left: range.image, right: native.image, apart })
    const changed = await compare(0)
    const beyondRounding = await compare(2)
    assert.equal(beyondRounding.count, 0, `${mode}: all RGB channels must be within 2/255; ${JSON.stringify(beyondRounding)}`)
    assert.ok(changed.count <= 1152, `${mode}: at most 0.5% of 640×360 may round differently; ${JSON.stringify(changed)}`)
    results[mode] = { changed, screenshots: [range.filename, native.filename] }
  }
  return results
}

export async function heightmapShadows(context) {
  await writeHeightmapFixture(context.project)
  const scene = heightmapScene()
  const points = HILL_POINTS
  const { on: [on], off: [off] } = await capturePair(context, { scene, points, variant: 'heightmap' })
  scene.render.shadows.quality = 'off'
  const flatScene = structuredClone(scene)
  propsOf(flatScene, 'Hill').maxHeight = 0
  const [flat] = await captureShadow(context, { scene: flatScene, points, variant: 'heightmap-flat' })
  const dimScene = structuredClone(scene)
  propsOf(dimScene, 'Light', 'Sun').intensity = 0
  // With just ambient light, a non-blank frame has less contrast than the lit controls.
  const [dim] = await captureShadow(context, { scene: dimScene, points, variant: 'heightmap-dim', minSpread: 20 })
  scene.render.lighting.fog = { color: '#3050e0', near: 1, far: 8 }
  const [fog] = await captureShadow(context, { scene, points, variant: 'heightmap-fog' })
  return assertHillPixels({ on, off, flat, dim, fog })
}

export async function paintedHeightmapShadows(context) {
  await writePaintedHeightmapFixture(context.project)
  const scene = texturedHeightmapScene()
  const points = PAINT_POINTS
  const { on: [on], off: [off] } = await capturePair(context, { scene, points, variant: 'heightmap-painted' })
  assertPaintPixels(off.samples)
  scene.render.shadows.quality = 'off'
  const flatScene = structuredClone(scene)
  propsOf(flatScene, 'Hill').maxHeight = 0
  const [flat] = await captureShadow(context, { scene: flatScene, points, variant: 'heightmap-painted-flat' })
  const dimScene = structuredClone(scene)
  propsOf(dimScene, 'Light', 'Sun').intensity = 0
  const [dim] = await captureShadow(context, { scene: dimScene, points, variant: 'heightmap-painted-dim', minSpread: 20 })
  scene.render.lighting.fog = { color: '#3050e0', near: 1, far: 8 }
  const [fog] = await captureShadow(context, { scene, points, variant: 'heightmap-painted-fog' })
  return { ...assertHillPixels({ on, off, flat, dim, fog }), painted: off.samples.painted, base: off.samples.base, mixed: off.samples.mixed }
}

function assertPaintPixels({ painted, base, mixed }) {
  const [paintR, paintG] = painted.rgb
  const [baseR, baseG] = base.rgb
  const [mixR, mixG] = mixed.rgb
  const sample = JSON.stringify({ painted, base, mixed })
  assert.ok(paintR - paintG > 20 && baseG - baseR > 20, `the painted row must be red at -Z and the base green at +Z: ${sample}`)
  assert.ok(baseR + 6 < mixR && mixR < paintR - 6 && paintG + 6 < mixG && mixG < baseG - 6, `the centre must blend both textures: ${sample}`)
}

export async function staticGltf(context) {
  const scene = shadowScene()
  const caster = scene.entities.find((entity) => entity.name === 'Caster')
  caster.position = [0, 0, 0]
  caster.components = [{ type: 'Model', props: { src: 'src/art/dungeon-pillar.glb' } }]
  const { on: [on], off: [off] } = await capturePair(context, { scene, points: SUN_POINTS, variant: 'static-gltf' })
  const state = on.snapshot.entities.find((entity) => entity.name === 'Caster').components.find((component) => component.type === 'Model').state
  assert.match(state.src, /dungeon-pillar\.glb$/)
  return assertReceiverPair(on, off)
}
