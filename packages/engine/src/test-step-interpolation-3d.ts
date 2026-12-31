// Test support for the frames of a 3D scene drawn between two Simulation Steps
// (issue #464, ADR 0071), excluded from builds: what test-step-interpolation.ts
// does for 2D, with whole poses, and the two steps each frame stands between.
import * as THREE from 'three/webgpu'
import type { SceneCameraJson } from './camera.js'
import { Component } from './component.js'
import type { Game } from './game.js'
import type { GameOptions } from './game-options.js'
import { loadRapier } from './physics-3d/rapier-module.js'
import type { SceneEntityJson, SceneRegistry } from './scene.js'
import { scene3d } from './test-game-3d.js'
import { fakeRendering } from './test-renderer.js'
import { play } from './test-step-interpolation.js'
import { defined } from './test-support.js'

/** More than the arithmetic of a draw may be off by, in units and in radians. */
export const EXACT = 1e-6

export interface Pose {
  readonly position: THREE.Vector3
  readonly quaternion: THREE.Quaternion
}

/** The poses of the entities by name, and the scene camera's as `camera`. */
type Poses = Readonly<Record<string, Pose>>

export interface Frame3d {
  readonly drawn: Poses
  /** What the last Simulation Step left, as an `onFrame` hook of the frame read it, and what the one before it left. */
  readonly last: Poses
  readonly before: Poses
  readonly fraction: number
}

export interface Show3d {
  readonly game: Game
  /** Plays the next `count` frames of a 144 Hz display, none of which runs more than one step. */
  readonly frames: (count: number) => Frame3d[]
}

/** Moves and turns its entity on every step, in the frame of what it hangs from. */
export class Mover extends Component {
  static override componentName = 'Mover'
  /** Units per step. */
  move: [number, number, number] = [0, 0, 0]
  /** Radians per step: added to the entity's y angle or, with an `axis`, turned around it by the quaternion. */
  turn = 0
  axis: [number, number, number] | null = null
  override onUpdate(): void {
    const { entity, axis, turn } = this
    const { position, quaternion } = entity.local ?? entity.node
    position.add(new THREE.Vector3(...this.move))
    if (axis) quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis).normalize(), turn))
    else if (turn !== 0) entity.node.rotation.y += turn
  }
}

export const poseOf = ({ position, quaternion }: Pose): Pose => ({ position: position.clone(), quaternion: quaternion.clone() })

function posesOf(game: Game): Poses {
  const entities = game.entities.map(({ name, node }) => [name, poseOf(node)] as const)
  return Object.fromEntries([['camera', poseOf(game.cameraRig.sceneCamera)] as const, ...entities])
}

/** Starts a Game with a 3D scene of `entities`; `interpolate` is on unless `options` says otherwise. */
export async function play3d(
  { entities, camera }: { entities: SceneEntityJson[]; camera?: SceneCameraJson },
  components: SceneRegistry['components'] = {},
  options: Partial<GameOptions> = {},
): Promise<Show3d> {
  const show = await play(scene3d(entities, {}, camera), { Mover, ...components }, { physics: loadRapier, ...options })
  const { game } = show
  let steps = { before: posesOf(game), last: posesOf(game) }
  let drawn = steps.last
  let hasStepped = false
  game.onUpdate(() => {
    hasStepped = game.simulate
  })
  game.onFrame(() => {
    if (hasStepped) steps = { before: steps.last, last: posesOf(game) }
    hasStepped = false
  })
  onDraw(() => {
    // As three does before it draws.
    game.scene.updateMatrixWorld()
    game.camera.updateMatrixWorld()
    drawn = posesOf(game)
  })
  const nextFrame = (): Frame3d => {
    const [shot] = show.frames(1)
    return { ...steps, drawn, fraction: defined(shot).fraction }
  }
  return { game, frames: (count) => Array.from({ length: count }, nextFrame) }
}

/** Runs `look` in every draw from now on, after what already runs in it. */
export function onDraw(look: () => void): void {
  const { onRender } = fakeRendering
  fakeRendering.onRender = (scene, camera) => {
    onRender?.(scene, camera)
    look()
  }
}

/** The pose `fraction` of the way from one to the other, turned the short way. */
export function between(from: Pose, to: Pose, fraction: number): Pose {
  return { position: from.position.clone().lerp(to.position, fraction), quaternion: from.quaternion.clone().slerp(to.quaternion, fraction) }
}

/** How `inner` stands in the frame of `outer`, neither of them scaled. */
export function within(outer: Pose, inner: Pose): Pose {
  const unturned = outer.quaternion.clone().invert()
  const position = inner.position.clone().sub(outer.position).applyQuaternion(unturned)
  return { position, quaternion: unturned.multiply(inner.quaternion) }
}

/** The angle between two rotations, by the distance between them: three's `angleTo` loses the small ones. */
function turnBetween(a: THREE.Quaternion, b: THREE.Quaternion): number {
  const [from, to] = [new THREE.Vector4(...a.toArray()), new THREE.Vector4(...b.toArray())]
  // A quaternion and its negative are the same rotation.
  return 4 * Math.asin(Math.min(from.clone().sub(to).length(), from.clone().add(to).length()) / 2)
}

/** How far apart two poses are, their distance and their angle in one number. */
export const gap = (a: Pose, b: Pose): number => a.position.distanceTo(b.position) + turnBetween(a.quaternion, b.quaternion)

export const poseIn = (poses: Poses, name: string): Pose => defined(poses[name], name)

/** How far a frame drew `name` from its place between the two steps, and how far it went from one step to the other. */
export function driftOf({ drawn, before, last, fraction }: Frame3d, name: string): { drift: number; travel: number } {
  const [from, to] = [poseIn(before, name), poseIn(last, name)]
  return { drift: gap(poseIn(drawn, name), between(from, to, fraction)), travel: gap(from, to) }
}
