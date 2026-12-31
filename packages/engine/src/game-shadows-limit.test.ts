// @vitest-environment happy-dom
// A Game whose scene sets `render.shadows.maxLights` (issue #458): what each light reads, from the choice to the maps.
import * as THREE from 'three/webgpu'
import { describe, expect, it, vi } from 'vitest'

vi.mock('three/webgpu', async (importOriginal) =>
  (await import('./test-renderer.js')).withFakeRenderer(await importOriginal()),
)

import { Component } from './component.js'
import { PointLight } from './components/point-light.js'
import { SpotLight } from './components/spot-light.js'
import { Sun } from './components/sun.js'
import { frameMs } from './fixed-step-test-support.js'
import type { Game } from './game.js'
import type { SaveValue } from './saves/save-file.js'
import { loadScene, type SceneEntityJson, type SceneShadowsJson } from './scene.js'
import { SHADOW_FADE_STEPS } from './shadow-turns.js'
import { ready3dGame, registryOf, scene3d, use3dTestEnvironment } from './test-game-3d.js'
import { renderFrame, stepFrame } from './test-sprite-batches.js'
import { defined } from './test-support.js'

use3dTestEnvironment()

type Lamp = PointLight | SpotLight
type LampType = 'PointLight' | 'SpotLight'

const LIGHTS = registryOf({ Sun, PointLight, SpotLight })

/** A light in front of the camera, which looks at the origin from (0, 0, 10) and follows `lookAcross`. */
function lampAt(name: string, x: number, { type = 'PointLight', ...props }: { type?: LampType } & Record<string, unknown> = {}): SceneEntityJson {
  return { name, position: [x, 0, 0], components: [{ type, props: { intensity: 10, distance: 8, ...props } }] }
}

async function gameWith(entities: SceneEntityJson[], shadows: SceneShadowsJson): Promise<Game> {
  const { game } = await ready3dGame()
  loadScene(game, scene3d(entities, { shadows }), LIGHTS)
  renderFrame(game)
  return game
}

function lampOf(game: Game, name: string): Lamp {
  const entity = defined(game.find(name), name)
  return defined(entity.get(PointLight) ?? entity.get(SpotLight), `${name}'s light`)
}

const threeLight = (lamp: Lamp): THREE.PointLight | THREE.SpotLight => defined(lamp.light, 'its three light')

/** Moves the camera along x, so it looks at (x, 0, 0). */
function lookAcross(game: Game, x: number): void {
  game.camera.position.x = x
}

function step(game: Game, times: number): void {
  for (let count = 0; count < times; count += 1) stepFrame(game)
}

const casting = (game: Game, ...names: string[]): string[] => names.filter((name) => game.shadows.isCasting(lampOf(game, name)))

/** The shadow nodes a light reads: its own one without a limit, the shared ones with it. */
function shadowNodes(lamp: Lamp): (THREE.ShadowNode & { shadow: THREE.LightShadow })[] {
  const nodes: (THREE.ShadowNode & { shadow: THREE.LightShadow })[] = []
  threeLight(lamp).shadow.shadowNode?.traverse((node) => {
    if (node instanceof THREE.ShadowNode) nodes.push(node as THREE.ShadowNode & { shadow: THREE.LightShadow })
  })
  return nodes
}

/** The only map of a scene with `maxLights: 1`, for the kind of the light. */
const sharedMap = (lamp: Lamp): THREE.LightShadow => defined(shadowNodes(lamp)[0], 'a shared map').shadow

/** How much a light takes of that map: `1 - weight * darkness` is what it reads. */
function weightOf(lamp: Lamp): number {
  const reads = threeLight(lamp).shadow.shadowNode as unknown as { bNode: { aNode: { value: number } } }
  return reads.bNode.aNode.value
}

const place = (camera: THREE.Camera): number[] => camera.getWorldPosition(new THREE.Vector3()).toArray()

describe('the lights that cast', () => {
  it('casts from the light nearest to what the camera looks at, from the first frame, and leaves every light on', async () => {
    const game = await gameWith([lampAt('Far', 5), lampAt('Near', 1), lampAt('Other', -4)], { maxLights: 1 })

    expect(casting(game, 'Far', 'Near', 'Other')).toEqual(['Near'])
    expect(['Far', 'Near', 'Other'].map((name) => weightOf(lampOf(game, name)))).toEqual([0, 1, 0])
    for (const name of ['Far', 'Near', 'Other']) {
      expect(threeLight(lampOf(game, name))).toMatchObject({ visible: true, intensity: 10, castShadow: true })
    }
  })

  it('looks at what the camera follows, not at what stands next to the camera', async () => {
    const { game } = await ready3dGame()
    loadScene(game, scene3d([
      { name: 'Hero', position: [0, 0, 0], components: [] },
      { ...lampAt('By the camera', 0), position: [0, 1, 7] },
      { ...lampAt('By the hero', 0), position: [0, 1, -1] },
    ], { shadows: { maxLights: 1 } }, { kind: 'perspective', follow: 'Hero', distance: 8, pitch: 0, lookHeight: 0 }), LIGHTS)

    step(game, 1)
    expect(casting(game, 'By the camera', 'By the hero')).toEqual(['By the hero'])
  })

  it('gives no turn to a light that is hidden, off, or told not to cast', async () => {
    const game = await gameWith([
      lampAt('Off', 0, { intensity: 0 }), lampAt('No shadow', 0, { castShadows: false }), lampAt('Hidden', 0), lampAt('Lit', 5),
    ], { maxLights: 1 })
    defined(game.find('Hidden')).node.visible = false
    step(game, SHADOW_FADE_STEPS * 2)

    expect(casting(game, 'Off', 'No shadow', 'Hidden', 'Lit')).toEqual(['Lit'])
  })
})

describe('the limit', () => {
  it('counts lights of both kinds together, and each reads only the maps of its kind', async () => {
    const game = await gameWith([lampAt('Bulb', 1), lampAt('Beam', 2, { type: 'SpotLight' }), lampAt('Late', 5, { type: 'SpotLight' })], { maxLights: 2 })

    expect(casting(game, 'Bulb', 'Beam', 'Late')).toEqual(['Bulb', 'Beam'])
    expect(shadowNodes(lampOf(game, 'Bulb')).map((node) => node instanceof THREE.PointShadowNode)).toEqual([true, true])
    expect(shadowNodes(lampOf(game, 'Beam')).map((node) => node instanceof THREE.PointShadowNode)).toEqual([false, false])
    expect(shadowNodes(lampOf(game, 'Late'))).toEqual(shadowNodes(lampOf(game, 'Beam')))
    step(game, 3)
    lookAcross(game, 5)
    for (let count = 0; count < SHADOW_FADE_STEPS * 3; count += 1) {
      step(game, 1)
      expect(casting(game, 'Bulb', 'Beam', 'Late').length).toBeLessThanOrEqual(2)
    }
  })

  it('keeps the shadow of the Sun, and only that one, with a limit of 0', async () => {
    const game = await gameWith([{ name: 'Sun', components: [{ type: 'Sun' }] }, lampAt('Bulb', 1), lampAt('Beam', 1, { type: 'SpotLight' })], { maxLights: 0 })
    const sun = defined(defined(game.find('Sun')).get(Sun))

    expect(game.shadows.isCasting(sun)).toBe(true)
    expect(defined(sun.light)).toMatchObject({ castShadow: true })
    expect(defined(sun.light).shadow.mapSize.toArray()).toEqual([2048, 2048])
    expect(casting(game, 'Bulb', 'Beam')).toEqual([])
    expect([...shadowNodes(lampOf(game, 'Bulb')), ...shadowNodes(lampOf(game, 'Beam'))]).toEqual([])
  })
})

describe('the shared map', () => {
  it('is drawn as the PointLight that has it asks, wherever it moves', async () => {
    const game = await gameWith([lampAt('Bulb', 1, { shadowMapSize: 256, shadowBias: -0.01, shadowRadius: 3 }), lampAt('Other', 6)], { maxLights: 1 })
    const bulb = lampOf(game, 'Bulb')
    const map = sharedMap(bulb)
    const node = shadowNodes(bulb)[0] as THREE.PointShadowNode

    expect(map).toMatchObject({ autoUpdate: true, bias: -0.01, normalBias: 0.02, radius: 3 })
    expect(map.mapSize.toArray()).toEqual([256, 256])
    expect((map.camera as THREE.PerspectiveCamera).far).toBe(8)
    expect(node.light.getWorldPosition(new THREE.Vector3()).toArray()).toEqual([1, 0, 0])

    defined(game.find('Bulb')).position.set(2, 3, 0)
    bulb.distance = 5
    bulb.shadowBias = 0
    renderFrame(game)
    expect(node.light.getWorldPosition(new THREE.Vector3()).toArray()).toEqual([2, 3, 0])
    expect((map.camera as THREE.PerspectiveCamera).far).toBe(5)
    expect(map.bias).toBe(0)
  })

  it('is drawn with the cone of the SpotLight that has it', async () => {
    const game = await gameWith([lampAt('Beam', 1, { type: 'SpotLight', angle: 20 }), lampAt('Other', 6, { type: 'SpotLight' })], { maxLights: 1 })
    const beam = lampOf(game, 'Beam') as SpotLight
    const node = defined(shadowNodes(beam)[0])
    const look = (): { fov: number; at: number[]; toward: number[] } => {
      node.shadow.updateMatrices(node.light)
      const camera = node.shadow.camera as THREE.PerspectiveCamera
      return { fov: camera.fov, at: place(camera), toward: camera.getWorldDirection(new THREE.Vector3()).toArray() }
    }

    // three turns a camera that looks straight down by a hair, so it has an up.
    expect(look()).toEqual({ fov: expect.closeTo(40, 6) as number, at: [1, 0, 0], toward: [0, -1, 0].map((value) => expect.closeTo(value, 3) as number) })
    beam.angle = 35
    beam.direction = [1, 0, 0]
    defined(game.find('Beam')).position.set(-1, 2, 0)
    renderFrame(game)
    expect(look()).toEqual({ fov: expect.closeTo(70, 6) as number, at: [-1, 2, 0], toward: [1, 0, 0].map((value) => expect.closeTo(value, 3) as number) })
  })
})

describe('the shared map, from a light to another', () => {
  it.each(['PointLight', 'SpotLight'] as const)('passes from a %s to another through a fade that touches no light', async (type) => {
    const game = await gameWith([lampAt('Left', -4, { type }), lampAt('Right', 4, { type, shadowBias: -0.02 })], { maxLights: 1 })
    const [left, right] = [lampOf(game, 'Left'), lampOf(game, 'Right')]
    const weights = (): number[] => [weightOf(left), weightOf(right)]
    const nodes = [threeLight(left).shadow.shadowNode, threeLight(right).shadow.shadowNode]
    lookAcross(game, -4)
    step(game, SHADOW_FADE_STEPS * 2)
    expect(weights()).toEqual([1, 0])

    lookAcross(game, 4)
    step(game, SHADOW_FADE_STEPS / 2)
    expect(weights()).toEqual([0.5, 0])
    expect(casting(game, 'Left', 'Right')).toEqual(['Left'])
    step(game, SHADOW_FADE_STEPS)
    expect(weights()).toEqual([0, 0.5])
    expect(casting(game, 'Left', 'Right')).toEqual(['Right'])
    expect(sharedMap(left).bias).toBe(-0.02)
    step(game, SHADOW_FADE_STEPS)
    expect(weights()).toEqual([0, 1])
    expect([left, right].map((lamp) => threeLight(lamp).intensity)).toEqual([10, 10])
    expect([threeLight(left).shadow.shadowNode, threeLight(right).shadow.shadowNode]).toEqual(nodes)
  })
})

it.each(['PointLight', 'SpotLight'] as const)('renews shared %s readers while paused without restarting a Shadow Turn', async (type) => {
  const game = await gameWith([lampAt('Left', -4, { type, shadowMapSize: 256 }), lampAt('Right', 4, { type })], { maxLights: 1 })
  const left = lampOf(game, 'Left')
  const light = threeLight(left)
  const disposed = vi.spyOn(light, 'dispose')
  lookAcross(game, 4)
  step(game, SHADOW_FADE_STEPS / 2)
  game.simulate = false
  expect(weightOf(left)).toBe(0.5)

  let previous = sharedMap(left)
  for (const filter of ['fast', 'soft']) {
    game.shadows.filter = filter
    renderFrame(game)
    const map = sharedMap(left)
    expect(map).not.toBe(previous)
    expect(map.mapSize.x).toBe(256)
    expect(weightOf(left)).toBe(0.5)
    expect(casting(game, 'Left', 'Right')).toEqual(['Left'])
    game.shadows.filter = filter
    renderFrame(game)
    expect(sharedMap(left)).toBe(map)
    previous = map
  }
  expect(disposed).toHaveBeenCalledTimes(2)
  expect(game.shadows.policy).toMatchObject({ quality: 'medium', maxLights: 1, filter: 'soft' })
})

describe('the shared map, for three', () => {
  it('is not drawn while no light has it', async () => {
    const game = await gameWith([lampAt('Bulb', 1), lampAt('Beam', 4, { type: 'SpotLight' })], { maxLights: 1 })
    expect(sharedMap(lampOf(game, 'Bulb')).autoUpdate).toBe(true)
    expect(sharedMap(lampOf(game, 'Beam')).autoUpdate).toBe(false)

    lookAcross(game, 40)
    step(game, SHADOW_FADE_STEPS)
    expect(casting(game, 'Bulb', 'Beam')).toEqual([])
    expect(sharedMap(lampOf(game, 'Bulb')).autoUpdate).toBe(false)
  })

  it('tells three to bind it again when it changes size, which three reads from the lights', async () => {
    const game = await gameWith([lampAt('Left', -4), lampAt('Right', 4, { shadowMapSize: 1024 })], { maxLights: 1 })
    const sizes = (): number[] => ['Left', 'Right'].map((name) => threeLight(lampOf(game, name)).shadow.mapSize.x)
    const seen = [sizes()]
    for (const x of [6, -6]) {
      lookAcross(game, x)
      step(game, SHADOW_FADE_STEPS * 2)
      seen.push(sizes())
    }
    // Back to its first size, and still not the numbers an object that was out of view last saw.
    expect(new Set(seen.map(String)).size).toBe(seen.length)
  })
})

/** Keeps where its entity stands on x. */
class Standpoint extends Component {
  static override componentName = 'Standpoint'
  override saveState(): SaveValue {
    return this.entity.position.x
  }
  override restoreState(state: SaveValue): void {
    this.entity.position.x = Number(state)
  }
}

it.each([null, 'yard'])('shows whole the shadows of where a Save puts the camera, in a paused game too (scene: %s)', async (scene) => {
  const { game } = await ready3dGame()
  const yard = scene3d(
    [{ name: 'Hero', components: [{ type: 'Standpoint' }] }, lampAt('Here', 1), lampAt('There', 21)],
    { shadows: { maxLights: 1 } }, { kind: 'perspective', follow: 'Hero', distance: 8, pitch: 0, lookHeight: 0 },
  )
  game.registerSceneCatalog({ scenes: { yard }, registry: registryOf({ PointLight, Standpoint }) })
  game.loadSceneByName('yard')
  game.simulate = false
  renderFrame(game)
  expect(casting(game, 'Here', 'There')).toEqual(['Here'])

  expect(game.saves.apply({ ...game.saves.capture(), scene, entities: [{ path: ['Hero'], components: { Standpoint: 20 } }] })).toBe(true)
  renderFrame(game)
  expect(casting(game, 'Here', 'There')).toEqual(['There'])
  expect(['Here', 'There'].map((name) => weightOf(lampOf(game, name)))).toEqual([0, 1])
})

describe('the steps, not the frames', () => {
  const lamps = [lampAt('Left', -4), lampAt('Right', 4)]

  /** 60 steps of a camera that goes over to Right and comes back to the middle, drawn after every `stepsPerFrame`. */
  async function visit(stepsPerFrame: number, shake: boolean): Promise<unknown[]> {
    const game = await gameWith([...lamps], { maxLights: 1 })
    let at = 0
    game.onUpdate(() => {
      at += 1
      lookAcross(game, at > 10 && at <= 25 ? 6 : 0)
    })
    if (shake) game.cameraEffects.shake({ intensity: 3, seconds: 2 })
    for (let steps = 0; steps < 60; steps += stepsPerFrame) (game as unknown as { runFrame(steps: number): void }).runFrame(stepsPerFrame)
    return [casting(game, 'Left', 'Right'), weightOf(lampOf(game, 'Left')), weightOf(lampOf(game, 'Right'))]
  }

  it('gives the same shadows however many frames drew them, shaken or not', async () => {
    const drawn = await visit(1, false)
    expect(drawn).toEqual([['Right'], 0, 1])
    expect(await visit(60, false)).toEqual(drawn)
    expect(await visit(1, true)).toEqual(drawn)
  })

  it('stands still while the game is paused', async () => {
    const game = await gameWith([...lamps], { maxLights: 1 })
    lookAcross(game, 6)
    step(game, 3)
    const paused = weightOf(lampOf(game, 'Left'))
    game.simulate = false
    step(game, 30)
    expect(weightOf(lampOf(game, 'Left'))).toBe(paused)
    expect(paused).toBeGreaterThan(0)
  })
})

/** Of each frame of a 144 Hz display with two lights that rise: how far under its light the map in use is drawn, how far back the frame is, and the turns. */
async function risingFrames(interpolate: boolean): Promise<{ under: number; back: number; turns: unknown[] }[]> {
  const { game } = await ready3dGame(undefined, undefined, { interpolate })
  loadScene(game, scene3d([lampAt('Left', -4), lampAt('Right', 4)], { shadows: { maxLights: 1 } }), LIGHTS)
  const [left, right] = [lampOf(game, 'Left'), lampOf(game, 'Right')]
  let steps = 0
  game.onUpdate(() => {
    steps += 1
    for (const { entity } of [left, right]) entity.position.y += 0.1
    lookAcross(game, steps > 10 ? 6 : -6)
  })
  return Array.from({ length: 120 }, (_, frame) => {
    ;(game as unknown as { tick(time: number): void }).tick(frame * frameMs(144))
    const map = (shadowNodes(left)[0] as THREE.PointShadowNode).light.getWorldPosition(new THREE.Vector3())
    return { under: left.entity.position.y - map.y, back: 1 - game.stepFraction, turns: [casting(game, 'Left', 'Right'), weightOf(left), weightOf(right)] }
  })
}

it('draws a map from where its light is drawn between two steps, and gives the turns of the steps (issue #464)', async () => {
  const [between, off] = [await risingFrames(true), await risingFrames(false)]
  for (const { under, back } of between.slice(6)) expect(under).toBeCloseTo(0.1 * back, 9)
  expect(between.some(({ back }) => back > 0.5)).toBe(true)
  expect(off.every(({ under }) => under === 0)).toBe(true)
  expect(between.map(({ turns }) => turns)).toEqual(off.map(({ turns }) => turns))
  expect(new Set(between.map(({ turns }) => String(turns))).size).toBeGreaterThan(20)
})
