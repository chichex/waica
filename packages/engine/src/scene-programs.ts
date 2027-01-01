import { isRecord } from './scene-render-fields.js'

/** What three counts the users of. */
interface Counted {
  usedTimes: number
}

/** A shader program as three 0.187 keeps it, with each of its two shaders counted apart. */
interface RenderPipeline extends Counted {
  readonly vertexProgram: Counted
  readonly fragmentProgram: Counted
}

/** The part of three's internal `Pipelines` that is used here. */
interface Pipelines {
  readonly caches: ReadonlyMap<string, unknown>
  /** What it knows of a user, any object by its identity: the program it draws with. */
  get(user: object): { pipeline?: RenderPipeline }
  /** Forgets a user, and frees its program when it was the last one. */
  delete(user: object): unknown
}

/** A use of a program that is nobody's drawing: three counts it like the objects drawn with it, so it keeps the program alive. */
interface Hold {
  readonly pipeline: RenderPipeline
  /** Whether anything was drawn with it since the last sweep(). */
  isUsed: boolean
}

function isCounted(value: unknown): value is Counted {
  return isRecord(value) && typeof value.usedTimes === 'number'
}

function isRenderPipeline(value: unknown): value is RenderPipeline {
  return isRecord(value) && isCounted(value) && isCounted(value.vertexProgram) && isCounted(value.fragmentProgram)
}

function isPipelines(value: unknown): value is Pipelines {
  return isRecord(value) && value.caches instanceof Map && typeof value.get === 'function' && typeof value.delete === 'function'
}

/** three has no public way to keep a program, so its internals are checked: with others, or before it is initialized, there are none. */
function pipelinesOf(renderer: object): Pipelines | null {
  const pipelines = '_pipelines' in renderer ? renderer._pipelines : undefined
  return isPipelines(pipelines) ? pipelines : null
}

/** Whether three counts any use of the program besides the hold. */
function isDrawnWith({ pipeline }: Hold): boolean {
  return pipeline.usedTimes > 1
}

/**
 * The compiled shader programs of the 3D scenes of a Game (issue #488, ADR
 * 0080). three shares a program among all that needs the same shaders and
 * frees it with the last object drawn with it, so a restart would compile the
 * scene again. This adds one use to each, however many objects share it, and
 * takes it back when nothing used it from one sweep() to the next.
 *
 * It holds no object, geometry or texture. With a three whose internals are
 * others it holds nothing, and a restart compiles.
 */
export class ScenePrograms {
  /** By its program. */
  private readonly holds = new Map<unknown, Hold>()
  private transient?: WeakSet<RenderPipeline>

  /** `renderer` gives the Game's, which is built after this. */
  constructor(private readonly renderer: () => object) {}

  /** Holds the scene's programs, then draws any overlay whose programs must die with its materials. */
  frameDrawn(drawOverlay?: () => void): void {
    const pipelines = pipelinesOf(this.renderer())
    if (!pipelines) return drawOverlay?.()
    for (const pipeline of pipelines.caches.values()) {
      const hold = this.holds.get(pipeline)
      if (hold) hold.isUsed ||= isDrawnWith(hold)
      else if (isRenderPipeline(pipeline) && !this.transient?.has(pipeline)) this.hold(pipelines, pipeline)
    }
    if (drawOverlay) this.drawWithoutHolds(pipelines, drawOverlay)
  }

  private drawWithoutHolds(pipelines: Pipelines, drawOverlay: () => void): void {
    try {
      drawOverlay()
    } finally {
      // The scene's pipelines already have holds. Do not pin programs only the overlay drew on later frames either.
      const transient = this.transient ??= new WeakSet()
      for (const pipeline of pipelines.caches.values()) {
        if (!this.holds.has(pipeline) && isRenderPipeline(pipeline)) transient.add(pipeline)
      }
    }
  }

  /**
   * A scene took the place of another, or failed to: frees each program that
   * nothing uses now nor has used since the last sweep. So what a scene used
   * after its own sweep, destroyed since or not, waits for one more
   * replacement, and is still compiled if the next one shows it late. What it
   * used only before that sweep goes at the next, unless it has shown by then.
   */
  sweep(): void {
    for (const hold of this.holds.values()) {
      const isDrawn = isDrawnWith(hold)
      if (isDrawn || hold.isUsed) hold.isUsed = isDrawn
      else this.release(hold)
    }
  }

  /** The scene ended with no other after it: from now on each program lives as long as what is drawn with it. */
  releaseAll(): void {
    for (const hold of this.holds.values()) this.release(hold)
  }

  private hold(pipelines: Pipelines, pipeline: RenderPipeline): void {
    const hold: Hold = { pipeline, isUsed: true }
    pipelines.get(hold).pipeline = pipeline
    for (const counted of [pipeline, pipeline.vertexProgram, pipeline.fragmentProgram]) counted.usedTimes += 1
    this.holds.set(pipeline, hold)
  }

  private release(hold: Hold): void {
    this.holds.delete(hold.pipeline)
    pipelinesOf(this.renderer())?.delete(hold)
  }
}
