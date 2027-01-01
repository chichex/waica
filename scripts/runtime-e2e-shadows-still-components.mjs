// The components of the still-shadow case (issue #549), as source of the generated application of the shadow fixtures.

/** `shiftStep` is the Simulation Step at which an entity with `ShadowShift` goes to the opposite x. */
export function stillComponents(shiftStep) {
  return `class ShadowShift extends Component {
  static componentName = 'ShadowShift'
  steps = 0
  onUpdate() {
    this.steps += 1
    if (this.steps === ${shiftStep}) this.entity.position.x *= -1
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
