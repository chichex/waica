// Test support, excluded from builds: the class of three that shares a shader
// program among all that is drawn with it and frees it with the last one, for
// real, over a backend that draws nothing and lists what it compiles and frees.
import Pipelines from 'three/src/renderers/common/Pipelines.js'

interface Shader {
  readonly code: string
}

interface Program {
  readonly fragmentProgram: Shader
}

export class CountedPrograms {
  /** Every program compiled so far, in order, by the name draw() was given. */
  readonly compiled: string[] = []
  readonly freed: string[] = []
  /** The shaders alive now: three counts them, and frees them, apart from the programs they make. */
  readonly shaders = new Set<string>()
  /** What a renderer has at `_pipelines`. */
  readonly pipelines = new Pipelines(
    {
      createProgram: ({ code }: Shader) => this.shaders.add(code),
      destroyProgram: ({ code }: Shader) => this.shaders.delete(code),
      createRenderPipeline: ({ pipeline }: { pipeline: Program }) => this.compiled.push(pipeline.fragmentProgram.code),
      destroyPipeline: ({ fragmentProgram }: Program) => this.freed.push(fragmentProgram.code),
      getRenderCacheKey: () => '',
      needsRenderUpdate: () => false,
    },
    null,
    { createProgram: () => {}, destroyProgram: () => {} },
  )

  /** How many uses three counts of each program alive now. */
  get uses(): number[] {
    return [...this.pipelines.caches.values()].map(({ usedTimes }) => usedTimes)
  }

  /** Draws a new object with the program of `name`; what it returns destroys that object. */
  draw(name: string): () => void {
    const object = { material: null, getNodeBuilderState: () => ({ vertexShader: `${name} vertex`, fragmentShader: name }) }
    this.pipelines.getForRender(object)
    return () => {
      this.pipelines.delete(object)
    }
  }
}
