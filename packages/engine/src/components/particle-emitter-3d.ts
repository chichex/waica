import type * as THREE from 'three/webgpu'
import type { GameCamera } from '../camera-projection.js'
import type { ComponentSpace, ParamSpec } from '../component.js'
import type { Game } from '../game.js'
import { ParticleBatch3D } from '../particle-batch-3d.js'
import { MAX_INTENSITY, type ParticleSpawn } from '../particle-pool.js'
import type { Vec3Json } from '../scene-camera-3d.js'
import { sceneDrainsOf } from '../scene-drains.js'
import { EMISSION_PARAMS, PARTICLE_PARAMS, ParticleEmitterBase } from './particle-emitter-base.js'

/**
 * A fixed-capacity source of short-lived particles in a 3D scene: flat images
 * that always face the camera, unlit, drawn in one batch. Its fields mean
 * what the 2D ParticleEmitter's do, with a third axis on the vectors, all of
 * them along the world's axes: the entity gives its position and nothing
 * else. In a 2D scene it creates nothing.
 */
export class ParticleEmitter3D extends ParticleEmitterBase<ParticleBatch3D> {
  static override componentName = 'ParticleEmitter3D'
  static override space: ComponentSpace = '3d'
  static override displayName = 'Particle Emitter (3D)'
  static override params = {
    ...EMISSION_PARAMS,
    positionSpread: { label: 'Position spread', kind: 'vector3' },
    velocity: { label: 'Velocity', kind: 'vector3' },
    velocitySpread: { label: 'Velocity spread', kind: 'vector3' },
    gravity: { label: 'Gravity', kind: 'vector3' },
    ...PARTICLE_PARAMS,
    intensity: { label: 'Intensity', min: 0, max: MAX_INTENSITY },
    blend: { label: 'Blend', options: ['normal', 'additive'] },
  } satisfies Record<string, ParamSpec>

  override positionSpread: Vec3Json = [0, 0, 0]
  override velocity: Vec3Json = [0, 0, 0]
  override velocitySpread: Vec3Json = [0, 0, 0]
  override gravity: Vec3Json = [0, 0, 0]
  /**
   * Multiplies the color of the particles emitted from now on, in both blends: past 1 they can be brighter than
   * white, which `render.post.hdr` keeps and `bloom` makes glow.
   */
  intensity = 1

  override onReady(): void {
    if (this.game.space !== '3d') return
    this.mount(new ParticleBatch3D(this.batchOptions()))
  }

  /**
   * One step of these particles alone while the Game does not simulate (issue #453): the editor shows the selected
   * emitter in edit mode through it, once per frame. With `emitting` off none is left. In Play it does nothing:
   * onUpdate steps them then.
   */
  previewStep(dt: number): void {
    if (this.game.simulate) return
    if (this.emitting) this.onUpdate(dt)
    else this.previewReset()
  }

  /** Ends an edit-mode preview (issue #453): no particle is left. In Play it does nothing. */
  previewReset(): void {
    if (!this.game.simulate) this._batch?.clear()
  }

  /** @internal */
  override syncDrawn(behind: number): void {
    this._batch?.syncDrawn(behind)
  }

  /** @internal Turns the particles to the camera of the frame about to be drawn. */
  face(camera: GameCamera): void {
    this._batch?.face(camera, this.entity.position)
  }

  /** @internal Turns the particles that `face` wrote to another camera of the same frame, as the mirrored one of a Reflection. */
  turn(camera: THREE.Camera): void {
    this._batch?.turn(camera, this.entity.position)
  }

  /** @internal What its particles are drawn with, which hangs from the scene and not from the entity; none in a 2D one. */
  get particleMesh(): THREE.Object3D | undefined {
    return this._batch?.mesh
  }

  protected override advanceParticles(dt: number): void {
    this._batch?.advance(dt)
  }

  protected override spawnConfig(): ParticleSpawn {
    return { ...super.spawnConfig(), intensity: this.intensity }
  }

  protected override drain(batch: ParticleBatch3D): void {
    batch.detach(this.entity.position)
    sceneDrainsOf(this.game).add(batch, this.movedInLastStep)
  }
}

/** Turns every particle of a 3D scene to the camera its next frame is drawn from; nothing in a 2D one. */
export function faceParticles(game: Game): void {
  if (game.space !== '3d') return
  const { camera, entities } = game
  camera.updateMatrixWorld()
  for (const { components } of entities) {
    for (const component of components) {
      if (component instanceof ParticleEmitter3D) component.face(camera)
    }
  }
  sceneDrainsOf(game).face(camera)
}
