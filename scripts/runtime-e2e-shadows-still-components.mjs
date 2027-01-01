// The components of the still-shadow case (issue #549), as source of the generated application of the shadow fixtures.

/**
 * `shift` is the Simulation Step at which an entity with `ShadowShift` goes to the opposite x, and `halt` the last one in
 * which an entity with `ShadowWalker` walks.
 */
export function stillComponents({ shift, halt }) {
  return `class ShadowShift extends Component {
  static componentName = 'ShadowShift'
  steps = 0
  onUpdate() {
    this.steps += 1
    if (this.steps === ${shift}) this.entity.position.x *= -1
  }
}
class ShadowWalker extends Component {
  static componentName = 'ShadowWalker'
  steps = 0
  onUpdate(dt) {
    this.steps += 1
    if (this.steps <= ${halt}) this.entity.position.x += 4 * dt
  }
}
// Every render of a frame, the shadow maps' too, counted from one frame hook to the next.
class ShadowTriangles extends Component {
  static componentName = 'ShadowTriangles'
  counts = []
  onFrame() {
    const { info } = this.game.renderer
    info.autoReset = false
    this.counts.push(info.render.triangles)
    info.reset()
  }
  inspectState() { return { frames: this.counts.slice(1) } }
}`
}
