# The textures of a glb stay compressed on the GPU

A PNG or a JPEG takes its full size in the memory of the GPU, however small its file, and a glb whose textures are KTX2 (`KHR_texture_basisu`), which do not, was refused (issue #483, second half of item C5 of #432). The engine now loads them. This follows [ADR 0076](./0076-glb-decoders-load-on-demand.md) in everything it decided: the decoder loads on demand, ships with the game, can be asked for again after a failed download, and the MCP decodes nothing. What follows is what textures add to it.

**The formats come from the renderer.** A KTX2 texture is kept in a form that no GPU reads, and three's `KTX2Loader` turns it, in a worker, into the best format that the GPU has. So the loader of models has to ask the renderer, which is built after it and initializes later. `GltfModelBackend` takes a function that gives the renderer once it is ready, and only a file with KTX2 textures waits for it. Without a renderer, with one that failed to initialize, or on a GPU with no such format, the textures are decoded to plain ones: the model draws the same and saves no memory.

**One loader for each set of formats**, shared by the Games of the page, instead of one for each renderer: each loader keeps up to four workers until it is disposed, and a page that builds its Game again would pile them up. Games whose GPU answers differently, one on WebGPU and one on WebGL2, get a loader each.

**Emulated formats are left out.** On Linux, Mesa offers ASTC and ETC2 on GPUs that lack them, and unpacks the textures in memory. three knows it, but only for its `WebGLRenderer`; the engine reaches WebGL2 through `WebGPURenderer`, so it repeats the same test for that backend.

**The decoder has to be there before the file is parsed.** `GLTFLoader` writes a texture that fails to the console and goes on, which would leave a model without its textures and with no second try. So the two files of the decoder are waited for first, and when they do not arrive the model fails, as with Draco. A file that also brings plain textures, for programs that do not read KTX2, is drawn with those instead, with a warning.

**What it costs.** A build gains 0.65 MB in files (`examples/third-person` goes from 8.58 to 9.23 MB): 527 KB are the wasm of Basis Universal, 58 KB its script and 59 KB `KTX2Loader`. A game with no KTX2 texture downloads none of it, and the first file with one downloads it all. Measured with Vite 8.4.1, without a browser: the dev servers of an example, of the editor and of a project with the engine installed from its build serve both files, and a build with base `/` and one with base `./` emit them and point to them. The e2e draw the textures in a browser from a dev server, compressed and decoded to plain ones, and load one in the editor and in the packaged desktop app.

**A loose `.ktx2`**, for a sprite, the sky or the Environment Light, still fails. Its warning now says that the format works only inside a glb.

**Known limits**, accepted rather than given a mechanism:

- A site with a Content Security Policy has to allow `'unsafe-eval'` in `script-src`, not only `'wasm-unsafe-eval'`: the script of Basis Universal writes functions from text as it starts. It needs `blob:` in `worker-src` too. Where any of it is forbidden, a model with KTX2 textures never finishes loading, or arrives without them.
- Node has no `Worker`, so a project's own test cannot load such a file there. The engine's tests run the real worker code in their own thread.
- A texture whose sides are not multiples of 4 may not be drawn on WebGPU. The tool that the README names makes them so, and nothing checks it.
- A file that has both kinds of texture uses the KTX2 one, and so downloads the decoder, where before it drew the plain one. It goes back to the plain one only when the decoder does not arrive, not when its worker cannot run, so under the first two limits a file that loaded before may stop loading. The migration note says so.
- The workers stay alive and idle until the page closes, as Draco's do, and three warns in the console when a page has loaders for two sets of formats.

Rejected:

- **Compressing the textures on import or on build.** It loses quality, and which kind suits a texture is the author's choice; the engine's README gives the commands.
- **An option to choose the format.** three already ranks the ones the GPU has by quality, and no game has asked for another order.
