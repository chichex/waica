// Issue #553: the reflection of a flat surface, in the third-person leg's generated Project
// (runtime-e2e-third-person.mjs). A component written into that Project gives a puddle the reflection of a red box and of
// a wall of more than a thousand copies, and leaves a green box out. The pixels are read on a stage of its own, floating
// over the courtyard under a full Ambient Light: each thing's image is where its mirrored point shows through the camera.
// The compiled scene check (runtime-e2e-third-person-compile.mjs) uses the same component.
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { maxChannelDifference } from './runtime-e2e-lighting.mjs'
import { assertOcclusion } from './runtime-e2e-third-person-occlusion.mjs'

/**
 * Goes after the Model of its entity, and that entity after the `chosen` in its scene. As the scene loads, if
 * `reflects`, it draws that Model with their reflection.
 */
const PUDDLE = `import { Component, createReflection3d, Model, THREE } from '@waica/engine'
export class PuddleReflection extends Component {
  static componentName = 'PuddleReflection'
  chosen = []
  reflects = true
  material = null
  onReady() {
    if (!this.reflects) return
    const reflection = createReflection3d(this.game, this.entity, this.chosen.map((name) => this.game.find(name)))
    this.material = new THREE.MeshBasicNodeMaterial()
    this.material.colorNode = reflection.node
    this.entity.get(Model).setMaterial(this.material)
  }
  onDestroy() {
    this.material?.dispose()
  }
}
`

/** Writes the component into `project`; returns what takes it out. */
export async function writePuddleReflection(project) {
  const components = path.join(project, 'src/components')
  const file = path.join(components, 'puddle-reflection.ts')
  await mkdir(components, { recursive: true })
  await writeFile(file, PUDDLE)
  return () => rm(file)
}

/** The Game's clear color (template main.ts), which the puddle reflects where nothing chosen stands. */
const BACKGROUND = [0x1a, 0x1a, 0x2e]
const BACKGROUND_TOLERANCE = 4
/** The most a pixel of the picture that the reflection must leave alone may change, per channel. */
const SAME_TOLERANCE = 2
/** The height of the puddle's top. */
const GROUND = 20
const CAMERA = { kind: 'perspective', position: [0, 23, 6], target: [0, 20.5, -1], fov: 55 }
const CHOSEN_AT = [-2.5, 21, -1]
const LEFT_OUT_AT = [2.5, 21, -1]
/** 30 by 35 copies, side to side: past 1000, three keeps their places in a vertex buffer. */
const COPIES = Array.from({ length: 30 * 35 }, (_, index) => {
  const [column, row] = [index % 30, Math.floor(index / 30)]
  return `${(column * 0.1 - 1.45).toFixed(2)} ${(row * 0.1 + 0.05).toFixed(2)} 0 0 0 0 1 1 1`
}).join(';')
/** A point on the front of the wall of copies. */
const COPY_AT = [0.05, 21.5, -1.95]

const box = (name, position, color) => ({ name, position, components: [{ type: 'Model', props: { shape: 'box', color } }] })

const stage = (reflects) => [
  box('Chosen', CHOSEN_AT, 0xff0000),
  box('Left Out', LEFT_OUT_AT, 0x00ff00),
  { name: 'Flock', position: [0, GROUND, -2], components: [{ type: 'Model', props: { shape: 'box', color: 0x0000ff, size: 0.1, copies: COPIES } }] },
  {
    name: 'Puddle',
    position: [0, GROUND, 0],
    components: [
      { type: 'Model', props: { shape: 'plane', size: 8 } },
      { type: 'PuddleReflection', props: { chosen: ['Chosen', 'Flock'], reflects } },
    ],
  },
]

const mirrored = ([x, y, z]) => [x, 2 * GROUND - y, z]

async function stagePoints(projector, view) {
  const project = await projector(view)
  return {
    chosen: project(mirrored(CHOSEN_AT)),
    leftOut: project(mirrored(LEFT_OUT_AT)),
    copyReflected: project(mirrored(COPY_AT)),
    copy: project(COPY_AT),
  }
}

/** The chosen show in the puddle where they must, the one left out does not, and the picture keeps its copies. */
async function assertReflection(context, { capture, projector, shadowOff }) {
  await writePuddleReflection(context.project)
  const frameOf = async (name, reflects) => {
    const frame = await capture(context, (scene) => {
      shadowOff(scene)
      scene.render = { ...scene.render, lighting: { ambient: { color: '#ffffff', intensity: 1 } }, post: undefined }
      scene.camera = CAMERA
      scene.entities = stage(reflects)
      scene.ui = []
    }, (view) => stagePoints(projector, view))
    await context.keep(`reflection-${name}`, frame.image)
    return frame.samples
  }
  const plain = await frameOf('none', false)
  const reflected = await frameOf('chosen', true)
  const detail = JSON.stringify({ plain, reflected })
  // Under the Ambient Light alone a full channel comes out around 150: the margins are far under that.
  const [red, redGreen, redBlue] = reflected.chosen
  assert.ok(red > 100 && redGreen < 70 && redBlue < 70, `the puddle must show the chosen red box; ${detail}`)
  const [copyRed, copyGreen, copy] = reflected.copyReflected
  assert.ok(copy > 100 && copyRed < 70 && copyGreen < 70, `the puddle must show the chosen blue copies; ${detail}`)
  assert.ok(maxChannelDifference(reflected.leftOut, BACKGROUND) <= BACKGROUND_TOLERANCE, `where the green box left out would show, the puddle must show the background; ${detail}`)
  assert.ok(reflected.copy[2] > 100, `the picture must show the copies; ${detail}`)
  assert.ok(maxChannelDifference(reflected.copy, plain.copy) <= SAME_TOLERANCE, `the reflection must leave the copies of the picture as they were; ${detail}`)
  return { plain, reflected }
}

/** The two passes that draw ahead of the picture, on stages of their own. The helpers are the third-person leg's own. */
export async function assertOcclusionAndReflection(context, helpers) {
  return {
    occlusion: await assertOcclusion(context, helpers),
    reflection: await assertReflection(context, helpers),
  }
}
