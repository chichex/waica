// Test-only: a checked-in binary fixture imported with Vite's `?inline`, which
// hands back the file as a base64 data URI. Excluded from builds like every
// `test-*` file.
declare module '*.glb?inline' {
  const dataUri: string
  export default dataUri
}

// Test-only: a source file read as text with Vite's `?raw`; public-api.test.ts
// reads index.ts this way, since the engine's tests have no Node types.
declare module '*.ts?raw' {
  const source: string
  export default source
}

// Test-only: a script of three's read as text with `?raw`, and its wasm as a
// base64 data URI, for the decoders of a compressed glTF.
declare module '*.js?raw' {
  const source: string
  export default source
}
declare module '*.wasm?url&inline' {
  const dataUri: string
  export default dataUri
}

// Test-only: three's own count of who uses each shader program, for
// test-pipelines.ts. three does not export it, and its types leave it out.
declare module 'three/src/renderers/common/Pipelines.js' {
  export default class Pipelines {
    constructor(backend: object, nodes: object | null, info: object)
    readonly caches: ReadonlyMap<string, { readonly usedTimes: number }>
    getForRender(renderObject: object): unknown
    delete(renderObject: object): unknown
  }
}

// Test-only: how three tells which renders share what it builds for a material; game-reflection-3d.test.ts asks it.
declare module 'three/src/renderers/common/RenderContexts.js' {
  export default class RenderContexts {
    constructor(renderer: object)
    get(renderTarget: object | null, mrt: null, callDepth: number, camera: object): { readonly stateKey: string }
  }
}

// Test-only: a checked-in glTF fixture read as its JSON text with `?raw`.
declare module '*.gltf?raw' {
  const json: string
  export default json
}
