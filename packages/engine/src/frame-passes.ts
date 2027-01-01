// A frame compiled and drawn aside from the canvas before it is shown (ADR 0089): its renders are recorded, then each is
// given to three's compileAsync, and what only a draw draws, the passes of a node and the shadow maps, is drawn, one
// piece per browser task.
import * as THREE from 'three/webgpu'

/** One render a frame asked for, with what three reads of the renderer as it was at the call. */
export interface FramePass {
  readonly scene: THREE.Object3D
  readonly camera: THREE.Camera
  readonly target: THREE.RenderTarget | null
  readonly context: THREE.WebGPURenderer['contextNode']
}

/** What a recorded frame holds, in its order: renders to compile, and what has to be drawn for real. */
export type FrameStep = FramePass | (() => void)

export interface AheadFrame {
  readonly renderer: THREE.WebGPURenderer
  /** The live scene: its render is the one that reads the shadow maps. */
  readonly scene: THREE.Scene
  readonly steps: readonly FrameStep[]
  /** False once another scene won or the Game is gone: nothing else of this frame runs. */
  readonly isLive: () => boolean
  /** Resolves on dispose(): a disposed renderer may never settle a compile. */
  readonly closed: Promise<void>
  /** Makes what a render that goes to the canvas is drawn aside into: a target like it, disposed once drawn into. */
  readonly offscreen: () => THREE.RenderTarget
}

/** A light whose shadow three may draw. */
type ShadowingLight = THREE.Light & { shadow: THREE.LightShadow }

/** Puts `method` in the place of the renderer's; returns what puts the renderer's back. */
function replaceMethod<Name extends 'render' | 'clear'>(
  renderer: THREE.WebGPURenderer,
  name: Name,
  method: THREE.WebGPURenderer[Name],
): () => void {
  const own = Object.getOwnPropertyDescriptor(renderer, name)
  renderer[name] = method
  return () => {
    if (own) Object.defineProperty(renderer, name, own)
    else Reflect.deleteProperty(renderer, name)
  }
}

/** Runs `draw` noting in `steps` each render it asks for, and drawing and clearing nothing. */
export function recordRenders(renderer: THREE.WebGPURenderer, steps: FrameStep[], draw: () => void): void {
  const restoreRender = replaceMethod(renderer, 'render', (scene: THREE.Object3D, camera: THREE.Camera) => {
    steps.push({ scene, camera, target: renderer.getRenderTarget(), context: renderer.contextNode })
  })
  const restoreClear = replaceMethod(renderer, 'clear', () => {})
  try {
    draw()
  } finally {
    restoreRender()
    restoreClear()
  }
}

/** Whether the frame is still wanted once the browser had a task of its own, to answer what waits for it. */
async function nextTask({ isLive }: AheadFrame): Promise<boolean> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
  return isLive()
}

/** Runs `work` with nothing under `root` culled: what a camera or a light does not see, it will once either turns. */
function unculled<Result>(root: THREE.Object3D, work: () => Result): Result {
  const culled: THREE.Object3D[] = []
  root.traverse((object) => {
    if (object.frustumCulled) culled.push(object)
  })
  for (const object of culled) object.frustumCulled = false
  try {
    return work()
  } finally {
    for (const object of culled) object.frustumCulled = true
  }
}

/** three reads the target and what to compile before `compileAsync` returns, so both go back at once. */
function startCompile(renderer: THREE.WebGPURenderer, { scene, camera, target }: FramePass): Promise<void> {
  renderer.setRenderTarget(target)
  try {
    return unculled(scene, () => renderer.compileAsync(scene, camera))
  } finally {
    renderer.setRenderTarget(null)
  }
}

/** The renderer's own context, while a compile has another one in its place. */
const borrowed = new WeakMap<THREE.WebGPURenderer, THREE.WebGPURenderer['contextNode']>()

/** For a draw between two frames of a compile: gives the renderer its own context back, if a compile has it. */
export function giveBackContext(renderer: THREE.WebGPURenderer): void {
  const own = borrowed.get(renderer)
  if (own) renderer.contextNode = own
}

/** Compiles one render with the target and the context it had. */
async function compilePass({ renderer, closed }: AheadFrame, pass: FramePass): Promise<void> {
  const own = renderer.contextNode
  borrowed.set(renderer, own)
  // three reads the context as it builds each material, long after the call: it stays until the compile settles.
  renderer.contextNode = pass.context
  try {
    await Promise.race([startCompile(renderer, pass), closed])
  } finally {
    borrowed.delete(renderer)
    renderer.contextNode = own
    // three binds the compile's own target again when it settles.
    renderer.setRenderTarget(null)
  }
}

/** Draws one render as draw() would: same target, same context. */
function drawPass(renderer: THREE.WebGPURenderer, { scene, camera, target, context }: FramePass): void {
  const own = renderer.contextNode
  renderer.contextNode = context
  renderer.setRenderTarget(target)
  try {
    unculled(scene, () => renderer.render(scene, camera))
  } finally {
    renderer.setRenderTarget(null)
    renderer.contextNode = own
  }
}

function castsShadow(object: THREE.Object3D): object is ShadowingLight {
  return (object as Partial<THREE.Light>).isLight === true && object.castShadow && 'shadow' in object
}

/** The maps a light reads: those of its shadow node (a ranged one, or the shared ones of `maxLights`), else its own. */
function mapsOf({ shadow }: ShadowingLight): THREE.LightShadow[] {
  const maps: THREE.LightShadow[] = []
  shadow.shadowNode?.traverse((node) => {
    if (node instanceof THREE.ShadowNode) maps.push((node as THREE.ShadowNode & { shadow: THREE.LightShadow }).shadow)
  })
  return maps.length > 0 ? maps : [shadow]
}

/** The shadow maps the next frame of `scene` would draw. */
function dueShadowMaps(scene: THREE.Scene): THREE.LightShadow[] {
  const maps = new Set<THREE.LightShadow>()
  scene.traverseVisible((object) => {
    if (castsShadow(object)) for (const map of mapsOf(object)) maps.add(map)
  })
  return [...maps].filter((map) => map.autoUpdate || map.needsUpdate)
}

/** Runs `draw` with `map` the only one of `maps` that three draws, and leaves the others as they were. */
function drawAlone(map: THREE.LightShadow, maps: readonly THREE.LightShadow[], draw: () => void): void {
  const others = maps
    .filter((other) => other !== map)
    .map((other) => ({ other, autoUpdate: other.autoUpdate, needsUpdate: other.needsUpdate }))
  for (const { other } of others) Object.assign(other, { autoUpdate: false, needsUpdate: false })
  try {
    draw()
  } finally {
    for (const { other, autoUpdate, needsUpdate } of others) Object.assign(other, { autoUpdate, needsUpdate })
  }
}

/**
 * compileAsync leaves out what a node draws of its own as it is drawn, as the bloom does its passes in the quad that
 * reads them. So each quad that goes to the canvas is drawn once, into a target in its place.
 */
async function drawCanvasQuads(frame: AheadFrame): Promise<void> {
  for (const step of frame.steps) {
    if (typeof step === 'function' || step.target || step.scene === frame.scene) continue
    if (!(await nextTask(frame))) return
    const aside = { ...step, target: frame.offscreen() }
    try {
      drawPass(frame.renderer, aside)
    } finally {
      aside.target.dispose()
    }
  }
}

async function drawEachMap(frame: AheadFrame, pass: FramePass, maps: readonly THREE.LightShadow[]): Promise<void> {
  for (const map of maps) {
    if (!(await nextTask(frame))) return
    drawAlone(map, maps, () => drawPass(frame.renderer, pass))
  }
}

/** compileAsync draws no shadow map: each is drawn here, one per task, by a draw of the scene. */
async function drawShadowMaps(frame: AheadFrame): Promise<void> {
  const { renderer, scene, steps } = frame
  const pass = steps.find((step): step is FramePass => typeof step !== 'function' && step.scene === scene)
  if (!pass || !renderer.shadowMap.enabled) return
  const maps = dueShadowMaps(scene)
  if (maps.length === 0) return
  if (pass.target) return drawEachMap(frame, pass, maps)
  if (!(await nextTask(frame))) return
  // The canvas keeps its picture: the scene is drawn into a target of these draws alone, and compiled for it first.
  const aside = { ...pass, target: frame.offscreen() }
  try {
    await compilePass(frame, aside)
    await drawEachMap(frame, aside, maps)
  } finally {
    aside.target.dispose()
  }
}

/** Compiles and draws the recorded frame aside, one piece per browser task, so the page keeps answering between two. */
export async function drawAhead(frame: AheadFrame): Promise<void> {
  for (const step of frame.steps) {
    if (!(await nextTask(frame))) return
    if (typeof step === 'function') unculled(frame.scene, step)
    else await compilePass(frame, step)
  }
  await drawCanvasQuads(frame)
  await drawShadowMaps(frame)
}
