/**
 * The compiles of a Game's frames, one at a time: three keeps the state of a compile on the renderer, so a second one
 * started before the first settled breaks both. `assets.prepare()` and the scenes compiled before they show share it.
 */
export class CompileQueue {
  /** Settles, never rejecting, once everything queued so far did. */
  private settled: Promise<void> = Promise.resolve()
  /** How many queued works did not settle yet. */
  private pending = 0
  private close: () => void = () => {}
  /** Resolves on dispose(): a disposed renderer may never settle a compile. */
  readonly closed = new Promise<void>((resolve) => {
    this.close = resolve
  })

  /** Runs `work` once everything queued before it settled. */
  add(work: () => Promise<void>): Promise<void> {
    this.pending += 1
    const done = this.settled.then(work).finally(() => {
      this.pending -= 1
    })
    this.settled = done.catch(() => {})
    return done
  }

  /** Starts `compile` in this very call, and what is added next waits for it; does nothing while something is under way. */
  now(compile: () => Promise<void>): void {
    if (this.pending > 0) return
    const started = Promise.race([compile(), this.closed])
    this.pending += 1
    this.settled = started.catch(() => {}).finally(() => {
      this.pending -= 1
    })
  }

  dispose(): void {
    this.close()
  }
}
