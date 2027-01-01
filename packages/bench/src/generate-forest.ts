// Writes the night forest (issue #475): the glbs of its pieces and the scene that
// repeats them up to about 2.6 million triangles. The places come from a fixed seed,
// so the same script always writes the same forest.
//
//   pnpm --filter @waica/bench forest-art     writes night-forest/src/art/*.glb, its sky
//                                             (art/night-sky.png) and
//                                             night-forest/src/scenes/main.scene.json
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import type { LighterVersion, ModelWind, SceneComponentJson, SceneEntityJson, SceneJson } from '@waica/engine'
// By its path: Node runs this script, and cannot follow the imports of the engine's entry. This module has none.
import { writeModelCopies } from '../../engine/src/model-copies.ts'
import { GRASS_PATCH_SIDE, OLD_TREE_FAR, OLD_TREE_LIGHT, grassFarGlb, grassGlb, oldTreeGlb, rockGlb, seededRandom, treeFarGlb, treeGlb, type Random } from './forest-art.ts'
import { nightSkyPng } from './night-sky.ts'

const FOREST_SOURCES = new URL('../night-forest/src/', import.meta.url)
/** The sky behind the forest (issue #481), which night-sky.ts draws. */
const SKY_FILE = 'night-sky.png'
/** The far trees fade into the color the sky has at the horizon (issue #476), so the wood has no edge. */
const FOG = { color: '#1a243e', near: 25, far: 120 }

/** Every file of night-forest/src/art/, by name. */
export function forestArt(): Map<string, Uint8Array> {
  return new Map([
    ['tree.glb', treeGlb()],
    ['tree-far.glb', treeFarGlb()],
    // The light one: the scene draws the full one, which forest.ts builds when it loads.
    ['old-tree.glb', oldTreeGlb(OLD_TREE_LIGHT)],
    ['old-tree-far.glb', oldTreeGlb(OLD_TREE_FAR)],
    ['rock.glb', rockGlb()],
    ['grass.glb', grassGlb()],
    ['grass-far.glb', grassFarGlb()],
  ])
}

/**
 * The lighter version of each piece and how far from the camera it takes over (issue #487).
 * generate-forest.test.ts checks that from there the piece keeps its shape.
 */
export const LIGHTER = {
  oldTree: { src: 'src/art/old-tree-far.glb', from: 24 },
  pine: { src: 'src/art/tree-far.glb', from: 18 },
  grass: { src: 'src/art/grass-far.glb', from: 16 },
} satisfies Record<string, LighterVersion>

/** How the wind moves each piece (issue #490): its leaves or its grass, by name, and never its bark. The rocks stand still. */
export const WIND = {
  oldTree: { wind: 0.1, windMaterials: ['leaves'] },
  pine: { wind: 0.2, windMaterials: ['needles'] },
  grass: { wind: 0.08, windMaterials: ['grass'] },
} satisfies Record<string, Partial<ModelWind>>

type Vec3 = [number, number, number]

/** A place on the ground that keeps every other one out of `radius`. */
interface Spot {
  x: number
  z: number
  radius: number
}

const CAMERA: Vec3 = [0, 5.2, 23]
/** Where pines and rocks stand, as [from, to]: nearly all of it in the camera's view. */
const WOOD = { x: [-24, 24], z: [-34, 11] } as const
/** Left open so that the camera sees the character, who stands in it. */
const CLEARING: Spot = { x: 0, z: 9, radius: 5.5 }
const KNIGHT: Vec3 = [0.8, 0, 10]

const OLD_TREES: Spot[] = [[-9, 1], [9.5, -1], [-3.5, -7], [5, -13], [-14, -12], [15, -17]].map(([x = 0, z = 0]) => ({ x, z, radius: 2.5 }))
const PINES = { count: 113, radius: 1.25 }
const ROCKS = { count: 70, radius: 0.6 }
/** From `nearZ`, where the camera's view meets the ground, away from it. */
const GRASS_PATCHES = { columns: 12, rows: 11, nearZ: 16 }

/** The first one stands beside the character: it is the one with a shadow. */
const LANTERNS: Spot[] = [
  [2.8, 8.4], [-5.5, 5], [7, 4.5], [-12, 6], [13, 5], [-7, -4], [1.5, -3], [11, -8], [-17, -5], [-9, -17], [3, -20],
].map(([x = 0, z = 0]) => ({ x, z, radius: 0.5 }))
const LANTERN_HEIGHT = 2

const hundredths = (value: number): number => Math.round(value * 100) / 100

function clashes(a: Spot, b: Spot): boolean {
  return Math.hypot(a.x - b.x, a.z - b.z) < a.radius + b.radius
}

/** Far more than the wood takes: past it, there is no room for what it asks. */
const MAX_TRIES = 100_000

/** `count` spots of the wood that clash neither with each other nor with the ones in `taken`. */
function scatter({ count, radius }: { count: number; radius: number }, taken: readonly Spot[], random: Random): Spot[] {
  const spots: Spot[] = []
  for (let tries = 0; spots.length < count; tries += 1) {
    if (tries === MAX_TRIES) throw new Error(`the wood has room for ${spots.length} of ${count} spots of radius ${radius}`)
    const spot = { x: hundredths(random(...WOOD.x)), z: hundredths(random(...WOOD.z)), radius }
    if (![...taken, ...spots].some((other) => clashes(spot, other))) spots.push(spot)
  }
  return spots
}

function model(props: Record<string, unknown>, castShadows = true): SceneComponentJson {
  return { type: 'Model', props: { ...props, castShadows, receiveShadows: true } }
}

/** Where a piece stands, how it is turned and its size. */
interface Place {
  position: Vec3
  rotation: Vec3
  scale: Vec3
}

/** A place at `spot`, turned and sized by chance so that the ones of a piece do not look alike. */
function placeAt({ x, z }: Spot, sizes: [number, number], random: Random): Place {
  const size = hundredths(random(...sizes))
  return { position: [x, 0, z], rotation: [0, Math.round(random(0, 360)), 0], scale: [size, size, size] }
}

interface Piece {
  src: string
  lighter?: LighterVersion
  wind?: Partial<ModelWind>
  places: Place[]
  castShadows?: boolean
}

/** The copies of a piece, drawn by one entity that stands at the origin, so their places are the world's. */
function copies(name: string, { src, lighter, wind, places, castShadows }: Piece): SceneEntityJson {
  return { name, components: [model({ src, ...(lighter ? { lighter: [lighter] } : {}), ...wind, matte: true, copies: writeModelCopies(places) }, castShadows)] }
}

function grassPatches(random: Random): Place[] {
  const { columns, rows, nearZ } = GRASS_PATCHES
  return Array.from({ length: columns * rows }, (_, patch) => {
    const column = patch % columns
    const row = Math.floor(patch / columns)
    return {
      position: [hundredths((column - (columns - 1) / 2) * GRASS_PATCH_SIDE), 0, hundredths(nearZ - (row + 0.5) * GRASS_PATCH_SIDE)],
      // Quarter turns: the patches are square, so their edges still meet.
      rotation: [0, 90 * Math.floor(random(0, 4)), 0],
      scale: [1, 1, 1],
    }
  })
}

/** A torch that faces the camera, on a post of its own. */
function lantern({ x, z }: Spot, index: number): SceneEntityJson[] {
  const name = `Lantern ${index + 1}`
  const turn = Math.round((Math.atan2(CAMERA[0] - x, CAMERA[2] - z) * 180) / Math.PI)
  // Only the first asks for a shadow, and says so in the others too: a light casts one unless told not to.
  const light = { color: '#ffb060', intensity: 24, distance: 10, offsetY: 0.9, offsetZ: 0.5, castShadows: index === 0 }
  return [
    {
      name, folder: 'Lights', position: [x, LANTERN_HEIGHT, z], rotation: [0, turn, 0],
      components: [model({ src: 'waica:tp-torch' }), { type: 'PointLight', props: light }],
    },
    {
      name: `${name} Post`, folder: 'Lights', parent: name, position: [0, -0.75, -0.1], scale: [0.2, 2.5, 0.2],
      components: [model({ shape: 'box', color: '#3a2a1c', matte: true })],
    },
  ]
}

function wood(): SceneEntityJson[] {
  const random = seededRandom(475)
  const standing = [CLEARING, ...OLD_TREES, ...LANTERNS]
  const pines = scatter(PINES, standing, random)
  const rocks = scatter(ROCKS, [...standing, ...pines], random)
  return [
    // Few and heavy, so each is a Model of its own.
    ...OLD_TREES.map((spot, index) => ({
      folder: 'Old trees', name: `Old Tree ${index + 1}`, ...placeAt(spot, [0.85, 1.1], random),
      components: [model({ src: 'src/art/old-tree.glb', lighter: [LIGHTER.oldTree], ...WIND.oldTree, matte: true })],
    })),
    copies('Pines', { src: 'src/art/tree.glb', lighter: LIGHTER.pine, wind: WIND.pine, places: pines.map((spot) => placeAt(spot, [0.8, 1.3], random)) }),
    copies('Rocks', { src: 'src/art/rock.glb', places: rocks.map((spot) => placeAt(spot, [0.3, 0.9], random)) }),
    // Without shadows of its own: at night they hardly show, and each view of a shadow would draw all the grass again.
    copies('Grass', { src: 'src/art/grass.glb', lighter: LIGHTER.grass, wind: WIND.grass, places: grassPatches(random), castShadows: false }),
  ]
}

/** The scene the Project plays: moon, ground, lanterns, character and wood, from a fixed camera. */
export function forestScene(): SceneJson {
  return {
    waicaScene: 3,
    render: {
      space: '3d',
      lighting: { ambient: { color: '#7f95d1', intensity: 0.3 }, fog: FOG, sky: { image: `src/art/${SKY_FILE}` } },
      // The Sun is outside this limit (ADR 0067): with one lantern, two lights cast shadows.
      shadows: { quality: 'medium', filter: 'fast', maxDistance: 40, maxLights: 1 },
    },
    camera: { kind: 'perspective', position: CAMERA, target: [0, 1.2, 0], fov: 55 },
    folders: ['Lights', 'Old trees'],
    entities: [
      { name: 'Ground', position: [0, -0.1, -20], scale: [140, 0.2, 140], components: [model({ shape: 'box', color: '#1c2616', matte: true }, false)] },
      { name: 'Moon', folder: 'Lights', components: [{ type: 'Sun', props: { direction: [-0.6, -1, -0.45], color: '#9db4ff', intensity: 1.2, castShadows: true } }] },
      ...LANTERNS.flatMap(lantern),
      { name: 'Knight', position: KNIGHT, rotation: [0, 15, 0], components: [model({ src: 'waica:tp-knight' }), { type: 'Animator', props: { initialClip: 'Idle' } }] },
      ...wood(),
    ],
  }
}

/** The scene file's text, with one entity per line. */
export function sceneText({ entities, ...head }: SceneJson): string {
  const lines = entities.map((entity) => `    ${JSON.stringify(entity)}`)
  return `${JSON.stringify(head, null, 2).slice(0, -'\n}'.length)},\n  "entities": [\n${lines.join(',\n')}\n  ]\n}\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = new Map<string, Uint8Array | string>([
    ...[...forestArt()].map(([file, bytes]) => [`art/${file}`, bytes] as const),
    [`art/${SKY_FILE}`, nightSkyPng()],
    ['scenes/main.scene.json', sceneText(forestScene())],
  ])
  for (const [file, content] of files) {
    const target = new URL(file, FOREST_SOURCES)
    mkdirSync(new URL('.', target), { recursive: true })
    writeFileSync(target, content)
    process.stdout.write(`forest-art: wrote ${file} (${Buffer.byteLength(content)} bytes)\n`)
  }
}
