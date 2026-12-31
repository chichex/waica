# A compressed glb brings its own decoder

A glb compressed with Draco or Meshopt failed to load: three's `GLTFLoader` needs a decoder for each, and the engine gave it none (issue #477, first half of item C5 of #432). The engine now loads the one a file needs, when a file needs it.

**On demand.** `GltfModelBackend` downloads the file, reads its JSON and looks at the extensions it declares before three parses it. `assets/glb-decoders.ts` is the one module that names the decoders, and each is a dynamic `import()` shared by every Game of the page, as Rapier is ([ADR 0028](./0028-3d-scenes-simulate-with-rapier.md)). A plain glb asks for nothing more than before.

**The decoders are three's own files.** Meshopt's is one module with its wasm inside. Draco's is a script and a wasm that `DRACOLoader` finds with `new URL(…, import.meta.url)`, which Vite turns into files of the project: the engine passes it `DRACO_GLTF_CONFIG`, the smaller build made for glTF. Checked with Vite 8.4.1, without a browser: the dev servers of an example, of the editor and of a project with the engine installed from its build serve both files, and a build with base `/` and one with base `./` emit them and point to them. The desktop build is a build with base `/`, served over `app://`. The e2e load a Draco file in a browser from a dev server, in the editor and in the packaged desktop app.

**What it costs.**

- A build gains 1.35 MB in files (`examples/third-person` goes to 8.58 MB), because Vite emits every file that `DRACOLoader` names: 1.31 MB are two builds of Draco, of which the engine uses one, and its fallback without wasm, 7 KB are its loader and 26 KB are Meshopt. A game with no compressed glb downloads none of it.
- The first Draco file downloads 258 KB of it, and the first Meshopt file 26 KB.

**What a file may require.** The engine refuses a file whose `extensionsRequired` has one that three's loader does not resolve, with an error that names the file and the extension, instead of drawing it wrong. The list is in `assets/glb-document.ts`, which the engine and the MCP share, so `validate_project` says the same before Play (`unsupported-model-extension`); a test holds it to what the installed `GLTFLoader` names. `KHR_texture_basisu` stayed out until KTX2 textures had their decoder ([ADR 0079](./0079-ktx2-textures-in-a-glb.md)). `KHR_meshopt_compression`, the newer name of Meshopt's extension, is in, since the same decoder reads it. An extension that is only used does not stop a file, as glTF defines it.

**The name of a file.** The editor serves art as `blob:` urls and a build may inline a small file as `data:`, so where the engine resolves an asset it keeps which project path such a url came from, for the messages.

**The MCP decodes nothing.** What it checks of a model, its clips, bones and extensions, is in the glb's JSON, which neither of them compresses. No check needs a "not checked" result.

**Known limits**, accepted rather than given a mechanism:

- Draco's workers, up to four, stay alive and idle until the page closes, since every Game shares them.
- Meshopt decodes on the main thread. Its decoder is fast and can use workers, if a large scene ever stalls.
- A site whose Content Security Policy forbids workers from `blob:` cannot load Draco files, and one that forbids wasm can load neither.
- Node has no `Worker`, so a project's own test cannot load a Draco file there. The engine's tests run the real worker code in their own thread.

Rejected:

- **A copy of Draco in the engine**, inlined in a module as Rapier's wasm is. It would add a generated file to keep in step with three, and a third to the download, to replace files that Vite already emits.
- **The decoders from a CDN.** A game has to work without internet and without a third party.
- **A static import.** Every game would download them.
- **Compressing files on import or on build.** It loses precision, so it is the author's choice; the engine's README gives the command.
