// @ts-check
import { Component } from '@waica/engine'

/**
 * The archetype's own component: bobs its entity up and down around where it
 * started, so a gem looks alive. It is plain engine code, the same as a
 * component a Project writes in src/components/; the editor shows its params
 * in the Inspector and the game runs it every Simulation Step.
 */
export class Bobber extends Component {
  static componentName = 'Bobber'
  static params = {
    height: { label: 'Height', min: 0, max: 2, step: 0.05 },
    speed: { label: 'Bobs per second', min: 0, max: 4, step: 0.1 },
  }
  /** It moves its entity over the 2D world's y axis. */
  static space = /** @type {const} */ ('2d')
  /** Runtime state, never authored: where in the bob it is and where it started. */
  static transient = ['phase', 'baseY']

  height = 0.15
  speed = 1
  phase = 0
  /** @type {number | null} */
  baseY = null

  onReady() {
    this.baseY = this.entity.position.y
  }

  /** @param {number} dt */
  onUpdate(dt) {
    this.phase = (this.phase + dt * this.speed) % 1
    this.entity.position.y = (this.baseY ?? 0) + Math.sin(this.phase * 2 * Math.PI) * this.height
  }
}
