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

// Test-only: a checked-in glTF fixture read as its JSON text with `?raw`.
declare module '*.gltf?raw' {
  const json: string
  export default json
}
