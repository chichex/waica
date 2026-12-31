// What a frame draws in a way that depends on where its camera is.
import * as THREE from 'three/webgpu'
import { Animator } from './components/animator.js'
import { Model } from './components/model.js'
import { faceParticles } from './components/particle-emitter-3d.js'
import type { Game } from './game.js'

/** Gives every Model of a 3D scene, and each of its copies, the version for its distance from the camera (issue #487, ADR 0082). */
function chooseModelVersions({ space, camera, entities }: Game): void {
  if (space !== '3d') return
  camera.updateMatrixWorld()
  const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld)
  for (const entity of entities) entity.get(Model)?.chooseVersion(eye, entity.has(Animator))
}

/**
 * Makes the scene ready for the camera its next frame is drawn from, once it
 * is in its place: the editor's in the editor. It comes before the shadow maps
 * of the frame, which draw the same versions the camera sees.
 */
export function prepareForCamera(game: Game): void {
  chooseModelVersions(game)
  faceParticles(game)
}
