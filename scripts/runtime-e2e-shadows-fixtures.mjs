// Issue #203 CA-17/I-12 and issue #204 CA-15: project-owned, opaque, isolated light fixtures.
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { stillComponents } from './runtime-e2e-shadows-still-components.mjs'

export const CANVAS = { width: 640, height: 360 }
export const FRAME = 13
export const SUN_POINTS = { shadow: [1.5, 0, 1.5], control: [-4, 0, 2] }
export const POINT_POINTS = { shadow: [0, 0, 0], control: [0.5, 0, 0.5] }

/**
 * Issue #204 CA-15/CA-6. One SpotLight 1.5 above an opaque Plate, pointing down;
 * 5 below it, along the same axis, lies an opaque Ground. Its `distance` is 9
 * and its shadow range 2, so the Plate (depth 1.5) is inside the range and the
 * Ground (depth 5) is lit but outside it. The Caster (depth 0.75, 0.4 wide)
 * shadows the Plate under it, and would shadow the Ground's `beyond` point if
 * the range reached it. The cone's half-angle is 45 degrees: `control` and
 * `beyond` lie well inside it, `outside` lies past it on the Ground.
 */
export const SPOT = {
  position: [0, 1.5, 0], direction: [0, -1, 0], angle: 45, distance: 9, range: 2,
  plateDepth: 1.5, groundDepth: 5, casterDepth: 0.75, casterSize: 0.4,
}
export const SPOT_POINTS = {
  shadow: [0, 0, 0], control: [0.8, 0, 0],
  beyond: [0.7, -3.5, 0.7], outside: [-6.5, -3.5, 0],
}
export const POINTS = { sun: SUN_POINTS, point: POINT_POINTS, spot: SPOT_POINTS }
export const LIGHT_TYPES = { sun: 'Sun', point: 'PointLight', spot: 'SpotLight' }

export function model(name, position, props) {
  return { name, position, components: [{ type: 'Model', props }] }
}

function spotScene() {
  const [x, y, z] = SPOT.position
  return {
    waicaScene: 3,
    render: { space: '3d', shadows: { quality: 'medium' }, lighting: { ambient: { intensity: 0.15 } } },
    camera: { kind: 'perspective', position: [0, 3, 12], target: [0, -1.5, 0], fov: 55 },
    entities: [
      { name: 'Diagnostics', components: [{ type: 'ShadowDiagnostics' }] },
      model('Ground', [x, y - SPOT.groundDepth, z], { shape: 'plane', size: 30, castShadows: false }),
      // Mid grey: 1.5 from the light, a white Plate would clip at 255 and hide a faint shadow edge.
      model('Plate', [x, y - SPOT.plateDepth, z], { shape: 'plane', size: 2.4, color: '#808080', castShadows: false }),
      model('Caster', [x, y - SPOT.casterDepth, z], { shape: 'box', size: SPOT.casterSize }),
      { name: 'Light', position: SPOT.position, components: [{
        type: 'SpotLight',
        props: { castShadows: true, intensity: 20, distance: SPOT.distance, shadowMaxDistance: SPOT.range, angle: SPOT.angle, direction: SPOT.direction },
      }] },
    ],
  }
}

export function shadowScene(kind = 'sun') {
  if (kind === 'spot') return spotScene()
  const point = kind === 'point'
  return {
    waicaScene: 3,
    render: { space: '3d', shadows: { quality: 'medium' }, lighting: { ambient: { intensity: 0.15 } } },
    camera: { kind: 'perspective', position: point ? [4, 4, 5] : [6, 5, 8], target: [0, 0, 0], fov: 50 },
    entities: [
      { name: 'Diagnostics', components: [{ type: 'ShadowDiagnostics' }] },
      model('Ground', [0, 0, 0], { shape: 'plane', size: 20, castShadows: false }),
      model('Caster', point ? [-0.5, 0.5, -0.5] : [0, 1, 0], { shape: 'box', size: point ? 0.5 : 2 }),
      { name: 'Light', position: point ? [-1, 1, -1] : [0, 0, 0], components: [{
        type: point ? 'PointLight' : 'Sun',
        props: point ? { castShadows: true, intensity: 15, distance: 9, shadowMaxDistance: 2 } : { castShadows: true, intensity: 2, direction: [1, -2, 1] },
      }] },
    ],
  }
}

/**
 * Issue #458. Two equal PointLights 6 apart, each with a Caster of its own at
 * the place `shadowScene('point')` gives it, and neither reaching the other's:
 * their `distance` is 5. The camera looks nearer to the first. `control` and
 * `farControl` are lit in every case.
 */
export const LIMITED_POINTS = { near: [0, 0, 0], control: [0.5, 0, 0.5], far: [6, 0, 0], farControl: [6.5, 0, 0.5] }

export function limitedScene(shadows = {}) {
  const lamp = (name, x) => ({ name, position: [x, 1, -1], components: [{
    type: 'PointLight', props: { castShadows: true, intensity: 15, distance: 5, shadowMaxDistance: 2 },
  }] })
  return {
    waicaScene: 3,
    render: { space: '3d', shadows: { quality: 'medium', ...shadows }, lighting: { ambient: { intensity: 0.15 } } },
    camera: { kind: 'perspective', position: [1, 6, 8], target: [1, 0, 0], fov: 55 },
    entities: [
      { name: 'Diagnostics', components: [{ type: 'ShadowDiagnostics' }] },
      model('Ground', [0, 0, 0], { shape: 'plane', size: 30, castShadows: false }),
      model('Caster', [-0.5, 0.5, -0.5], { shape: 'box', size: 0.5 }),
      model('Far Caster', [5.5, 0.5, -0.5], { shape: 'box', size: 0.5 }),
      // The far light first, so the scene's order never decides for the near one.
      lamp('Far Light', 5), lamp('Light', -1),
    ],
  }
}

/** The pine of the benchmark's forest, bark and needles: a glb of two materials, which the case copies into the Project. */
export const TWO_MATERIALS = 'src/art/two-materials.glb'

/**
 * Issue #482. What stands in `copiesScene`, as [position, rotation, scale] in
 * the frame of an entity. The last of the Trees is behind the camera. The last
 * of the Crates hangs high out of the frame, and the Sun draws its shadow
 * around `offscreen`; the Lamp draws the one of the first around `lamp`, where
 * the Sun shines.
 */
const PLACES = {
  Trees: [[[-2, 0, 0], [0, 40, 0], [1, 1, 1]], [[3, 0, -3], [8, 200, -12], [1.2, 0.6, 1.4]], [[0, 0, 80], [0, 0, 0], [1, 1, 1]]],
  Crates: [[[2, 0.5, 2], [0, 20, 0], [1, 1, 1]], [[-0.6, 0.5, 4.8], [15, 45, 0], [0.6, 1.4, 0.8]], [[-6.5, 11, -4.5], [0, 0, 0], [2, 2, 2]]],
}
export const COPIES_POINTS = { offscreen: [-1, 0, 1], lamp: [0.8, 0, 3.4], control: [-4, 0, 4] }
/** How many more copies each entity has, far behind the camera and out of the reach of both lights: a buffer of thousands, as a meadow's, that every pass fills with other copies. Drawn one by one they would not show either, so the Models leave them out. */
export const UNSEEN_COPIES = 1200
const UNSEEN = Array.from({ length: UNSEEN_COPIES }, (_, index) => [[index, 0, 1000], [0, 0, 0], [1, 1, 1]])

/** One entity that draws a piece at each of its places as copies or, to compare with, a child with a Model of its own at each. */
function repeated(name, { asCopies, props, ...placed }) {
  const holder = { name, position: [0, 0, 0], ...placed }
  const places = PLACES[name]
  if (asCopies) return [{ ...holder, components: [{ type: 'Model', props: { ...props, copies: [...places, ...UNSEEN].map((place) => place.flat().join(' ')).join(';') } }] }]
  return [holder, ...places.map(([position, rotation, scale], index) => ({ ...model(`${name} ${index}`, position, props), parent: name, rotation, scale }))]
}

/** A Sun and a PointLight that cast in the same frame, the second through the maps of a limit as in the forest, over a file of two materials and a basic shape in a fog. */
export function copiesScene(asCopies) {
  return {
    waicaScene: 3,
    render: {
      space: '3d', shadows: { quality: 'medium', maxLights: 1 },
      lighting: { ambient: { intensity: 0.15 }, fog: { color: '#304860', near: 8, far: 40 } },
    },
    camera: { kind: 'perspective', position: [6, 5, 8], target: [0, 0, 0], fov: 50 },
    entities: [
      { name: 'Diagnostics', components: [{ type: 'ShadowDiagnostics' }] },
      model('Ground', [0, 0, 0], { shape: 'plane', size: 60, castShadows: false }),
      ...repeated('Trees', { asCopies, props: { src: TWO_MATERIALS }, position: [-2, 0, -3], rotation: [0, 30, 0], scale: [0.5, 0.5, 0.5] }),
      ...repeated('Crates', { asCopies, props: { shape: 'box', size: 1, color: '#c08040' } }),
      { name: 'Light', components: [{ type: 'Sun', props: { intensity: 2, direction: [1, -2, 1] } }] },
      { name: 'Lamp', position: [4.5, 2.5, -1], components: [{ type: 'PointLight', props: { intensity: 30, distance: 20, shadowMaxDistance: 12 } }] },
    ],
  }
}

/** The rock of the same forest: of another shape and another color than the pine, so nobody takes one for the other. */
export const LIGHTER_FILE = 'src/art/lighter.glb'

/**
 * Issue #487. Where the pieces of `versionsScene` hang, 1.5 over the ground, by
 * the file each has to draw: the camera is 9 units from the first, 14 to 15
 * from the next two and 21 from the last. The Sun draws the shadow of each
 * around the point of its name.
 */
const HUNG = { near: [4, 1.5, 0], far: [-3, 1.5, -3], alone: [-6, 1.5, 1], gone: [-6, 1.5, -9] }
const DRAWN_FILES = { near: TWO_MATERIALS, far: LIGHTER_FILE, alone: LIGHTER_FILE }
export const VERSION_POINTS = { near: [5, 0, 1], far: [-2.25, 0, -2.25], alone: [-5.25, 0, 1.75], control: [0, 0, 3] }

/**
 * One entity with copies and another with none, both of a file with a lighter
 * version from 12 units on and nothing from 17 on (`versions`), the same with
 * neither (`whole`), or the picture the first has to give: a Model for each
 * piece that is drawn, of the file that draws it (`expected`).
 */
export function versionsScene(kind) {
  const size = 0.6
  const props = { src: TWO_MATERIALS, ...(kind === 'versions' ? { lighter: [{ src: LIGHTER_FILE, from: 12 }], drawDistance: 17 } : {}) }
  const copies = [HUNG.near, HUNG.far, HUNG.gone].map((place) => [...place, 0, 0, 0, size, size, size].join(' ')).join(';')
  const single = (name, position, own) => ({ ...model(name, position, own), scale: [size, size, size] })
  return {
    waicaScene: 3,
    render: { space: '3d', shadows: { quality: 'medium' }, lighting: { ambient: { intensity: 0.15 } } },
    camera: { kind: 'perspective', position: [6, 5, 8], target: [0, 0, 0], fov: 50 },
    entities: [
      { name: 'Diagnostics', components: [{ type: 'ShadowDiagnostics' }] },
      model('Ground', [0, 0, 0], { shape: 'plane', size: 60, castShadows: false }),
      ...(kind === 'expected'
        ? Object.entries(DRAWN_FILES).map(([name, src]) => single(name, HUNG[name], { src }))
        : [model('Copies', [0, 0, 0], { ...props, copies }), single('Alone', HUNG.alone, props)]),
      { name: 'Light', components: [{ type: 'Sun', props: { intensity: 2, direction: [1, -2, 1] } }] },
    ],
  }
}

/**
 * Issue #490. The engine's wind, as model-wind.ts has it: where it blows to, and how much later the sway comes for each
 * unit along it. The posts of `windScene` stand half a wave apart, `at` so many halves from the origin, so the middle one
 * goes one way while the others go the other. A sway takes a second, and its two captures are half of one apart.
 */
const WIND = { x: 0.8, z: 0.6, wave: 0.5, reach: 0.6 }
export const WIND_FRAMES = [FRAME, FRAME + 30]
export const POSTS = { middle: { at: 0, height: 3 }, right: { at: 1, height: 1.8 }, left: { at: -1, height: 2.4 } }
const POST_SIDE = 0.4
const alongWind = (units) => [units * WIND.x, units * WIND.z]
const footOf = ({ at }) => alongWind(at * Math.PI / WIND.wave)

/** Where the axis of a post is at a frame, `part` of the way up, and where the Sun draws its shadow: across the wind, towards the camera. A box has corners at its base and its top alone, so it leans whole. */
function leaning(post, part, frame) {
  const sway = part * WIND.reach * Math.sin(2 * Math.PI * frame / 60 - post.at * Math.PI)
  const [x, z] = footOf(post).map((foot, axis) => foot + alongWind(sway)[axis])
  const up = part * post.height
  return { post: [x, up, z], shadow: [x - 0.6 * up, 0, z + 0.8 * up] }
}

/** Of each post and of its shadow: near the base, and near the top where it is in the first capture (`Here`) and in the second (`There`). */
export const WIND_POINTS = Object.fromEntries([['control', [2.5, 0, 1.9]], ...Object.entries(POSTS).flatMap(([name, post]) => {
  const [here, there] = WIND_FRAMES.map((frame) => leaning(post, 0.85, frame))
  // In between the two captures, where a base that stands still is in both.
  const still = (part) => leaning(post, part, 0)
  return [
    [`${name}Base`, still(0.1).post], [`${name}Here`, here.post], [`${name}There`, there.post],
    [`${name}ShadowBase`, still(0.2).shadow], [`${name}ShadowHere`, here.shadow], [`${name}ShadowThere`, there.shadow],
  ]
})])

/**
 * Red posts in a wind across the camera's view. The middle and the right one are copies, each with a turn and a size of its
 * own, of an entity that is turned and twice as large; the left one is a Model alone, turned and stretched. All of them
 * have to lean the same way and by the same metres.
 */
export function windScene() {
  const wind = { shape: 'box', color: '#ff2010', wind: WIND.reach, windSpeed: 1 }
  const copyOf = (post, turn) => {
    const [x, z] = footOf(post)
    return [-z / 2, post.height / 4, x / 2, 0, turn, 0, POST_SIDE / 2, post.height / 2, POST_SIDE / 2].join(' ')
  }
  const [leftX, leftZ] = footOf(POSTS.left)
  return {
    waicaScene: 3,
    render: { space: '3d', shadows: { quality: 'medium' }, lighting: { ambient: { intensity: 0.4 } } },
    camera: { kind: 'perspective', position: [-6.6, 6, 8.8], target: [0, 0.8, 0], fov: 50 },
    entities: [
      { name: 'Diagnostics', components: [{ type: 'ShadowDiagnostics' }] },
      model('Ground', [0, 0, 0], { shape: 'plane', size: 60, castShadows: false }),
      { ...model('Posts', [0, 0, 0], { ...wind, copies: [copyOf(POSTS.middle, 0), copyOf(POSTS.right, 40)].join(';') }), rotation: [0, 90, 0], scale: [2, 2, 2] },
      { ...model('Post', [leftX, POSTS.left.height / 2, leftZ], wind), rotation: [0, 215, 0], scale: [POST_SIDE, POSTS.left.height, POST_SIDE] },
      { name: 'Light', components: [{ type: 'Sun', props: { intensity: 2, direction: [-0.6, -1, 0.8] } }] },
    ],
  }
}

/** The same room through the native and range-limited shaders. Two lamps reach the middle; the rest are dispersed. */
export function localRangeRoom({ post, count = 10, overlapping = false }) {
  const scene = shadowScene('point')
  Object.assign(scene.render.lighting, { fog: { color: '#304860', near: 4, far: 24 }, environment: { intensity: 0.35 } })
  if (post) scene.render.post = { vignette: { intensity: 0.35, radius: 0.65 } }
  scene.entities.push(
    model('Gloss', [0, 0.65, -0.3], { shape: 'sphere', size: 1.2, color: '#809ab0' }),
    model('Copies', [0, 0, 0], { shape: 'box', size: 0.65, color: '#c08040', copies: '-2 0.5 -1 0 25 0 1 1 1;2 0.5 -2 0 30 0 1 1 1' }),
    { name: 'Dust', position: [0.8, 0.8, 1], components: [{ type: 'LitDust', props: { rate: 60, lifetime: 1, width: 0.35, height: 0.35, velocity: [0, 1, 0] } }] },
  )
  for (let index = 0; index < count; index += 1) scene.entities.push(rangeRoomLamp(index, overlapping))
  return scene
}

function rangeRoomLamp(index, overlapping) {
  const extra = index >= 2
  const side = index % 2 === 0 ? -1 : 1
  const outward = extra && overlapping
  const x = !extra ? side : side * (outward ? 1 + index / 30 : 6 + index)
  const direction = outward ? [side, 0, 0] : [0, -1, 0]
  const props = { distance: 4, castShadows: false }
  const light = outward || side === 1
    ? { type: 'SpotLight', props: { ...props, intensity: 12, direction, penumbra: 0.2 } }
    : { type: 'PointLight', props: { ...props, intensity: 7 } }
  return { name: `Local ${index}`, position: [x, 2, extra && !outward ? -3 : 0], components: [light] }
}

export function propsOf(scene, name, type = 'Model') {
  return scene.entities.find((entity) => entity.name === name).components.find((component) => component.type === type).props
}

// Generated application code: public engine imports, not a renderer or bridge fake.
const MAIN = `import { Animator, Component, Game, Model, ParticleEmitter3D, PointLight, SpotLight, StateMachine, Sun, THREE } from '@waica/engine'
import scene from './scenes/main.scene.json'

const browserErrors = []
const lightDraws = {}
const originalError = console.error.bind(console)
console.error = (...values) => {
  browserErrors.push(values.map(String).join(' '))
  originalError(...values)
}
window.addEventListener('error', (event) => browserErrors.push(event.message || 'resource load error'), true)
window.addEventListener('unhandledrejection', (event) => browserErrors.push(String(event.reason)))
class ShadowDiagnostics extends Component {
  static componentName = 'ShadowDiagnostics'
  inspectState() {
    const root = this.game.find('Caster')?.get(Model)?.root
    const bounds = root ? new THREE.Box3().setFromObject(root, true) : null
    return { browserErrors: [...browserErrors], lightDraws: { ...lightDraws }, casterBounds: bounds ? { min: bounds.min.toArray(), max: bounds.max.toArray() } : null }
  }
}

class ShadowMover extends Component {
  static componentName = 'ShadowMover'
  onUpdate(dt) { this.entity.position.x += 4 * dt }
}
class ShadowLimit extends Component {
  static componentName = 'ShadowLimit'
  onUpdate() { this.game.shadows.maxLights ??= 1 }
}
class ShadowFilterSwitch extends Component {
  static componentName = 'ShadowFilterSwitch'
  steps = 0
  onUpdate() {
    this.steps += 1
    if (this.steps === ${FRAME + 1}) this.game.shadows.filter = 'fast'
    if (this.steps === ${FRAME + 2}) this.game.shadows.filter = 'soft'
  }
}
class ShadowTeleport extends Component {
  static componentName = 'ShadowTeleport'
  onUpdate() { this.entity.position.set(500, 0, 500) }
}
${stillComponents({ shift: FRAME + 10, halt: FRAME + 30 })}

// ParticleEmitter3D itself uses an unlit material. Give its actual moving quads a lit
// material in this fixture so they exercise the same path as transparent lit game art.
class LitDust extends ParticleEmitter3D {
  static componentName = 'LitDust'
  onReady() {
    super.onReady()
    const { mesh, material } = this._batch
    const lit = new THREE.MeshStandardMaterial({
      name: 'Range Dust', transparent: true, vertexColors: true, depthWrite: false,
      flatShading: true, side: THREE.DoubleSide, alphaTest: material.alphaTest,
    })
    mesh.material = this._batch.material = lit
    material.dispose()
  }
}

function watchRoom(game, native) {
  const { renderer } = game
  if (native) renderer.lighting.getNode(game.scene).setupDirectLight = THREE.LightsNode.prototype.setupDirectLight
  const normal = new THREE.DataTexture(new Uint8Array([116, 135, 253, 255, 144, 117, 253, 255, 143, 138, 253, 255, 120, 110, 253, 255]), 2, 2)
  normal.magFilter = THREE.LinearFilter
  normal.minFilter = THREE.LinearMipmapLinearFilter
  normal.generateMipmaps = true
  normal.needsUpdate = true
  game.find('Gloss').get(Model).root.traverse((mesh) => {
    if (!mesh.isMesh) return
    Object.assign(mesh.material, { name: 'Range Gloss', normalMap: normal, roughness: 0.25, metalness: 0.45 })
  })
  const draw = renderer.backend.draw
  renderer.backend.draw = function observed(renderObject, info) {
    const { material, pipeline } = renderObject
    if (!material.isShadowPassMaterial && material.name.startsWith('Range ')) {
      lightDraws[material.name] = pipeline.fragmentProgram.code.includes('waicaLocalLightRange') ? 'range' : 'native'
    }
    return draw.call(this, renderObject, info)
  }
}

const canvas = document.querySelector('#game')
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('missing game canvas')
const game = new Game({ canvas, resolution: { width: 640, height: 360 }, background: 0x203040 })
game.registerSceneCatalog({
  scenes: { main: scene },
  registry: {
    components: { Animator, LitDust, Model, PointLight, SpotLight, StateMachine, Sun, ShadowLimit, ShadowFilterSwitch, ShadowMover, ShadowShift, ShadowTeleport, ShadowTriangles, ShadowWalker, ShadowDiagnostics },
    resolveAsset: (uri) => uri.startsWith('src/') ? '/' + uri : uri,
  },
})
game.loadSceneByName('main')
await game.assets.ready()
await game.ready()
if (game.find('Gloss')) watchRoom(game, NATIVE_RANGE_CONTROL)
if (import.meta.env.DEV) globalThis.__waica = { game }
game.start()
`

export async function writeShadowFixture(project, scene, nativeRange = false) {
  await writeFile(path.join(project, 'src/main.ts'), MAIN.replace('NATIVE_RANGE_CONTROL', String(nativeRange)))
  await writeFile(path.join(project, 'src/scenes/main.scene.json'), `${JSON.stringify(scene, null, 2)}\n`)
  // The scaffold already supplies #game; make its pixel layout unambiguous.
  await writeFile(path.join(project, 'index.html'), `<!doctype html><html><head><link rel="icon" href="data:," />
<style>html,body{margin:0;background:#203040}canvas{display:block;width:640px;height:360px}</style>
</head><body><canvas id="game"></canvas><script type="module" src="/src/main.ts"></script></body></html>\n`)
}
