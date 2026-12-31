# Ambient occlusion darkens only the Ambient Light

A 3D scene looked flat in its corners and where an object touches the floor, because the Ambient Light reaches them as much as an open wall (issue #451, item A3 of #432). `render.post.ambientOcclusion` shades them.

**It darkens the Ambient Light and nothing else.** three asks its context for an occlusion (`getAO`) while it builds each material, and multiplies only the light that comes from everywhere by the answer. That includes the Environment Light (issue #447). A Sun, a torch, an emissive material and the bloom stay as bright as they were. The engine's hook leaves transparent materials alone, as three's own `builtinAOContext` does, and unlit ones too, whose color three counts as Ambient Light. A material's own occlusion map stays, and the two multiply. The factor lies between 0 and 1 at any intensity, so the shade never takes light the Ambient Light did not give.

**The occlusion is three's `SSAONode`.** It ships its own blur, which stops at depth edges, and its samples follow a pattern fixed on the screen, so a still camera shows a still image with no history of frames. `FrameOcclusion` (engine, `frame-occlusion.ts`) gives it what it needs, right before the scene is drawn:

1. The depth and the normals of every opaque surface the camera sees, on any of its layers, at half the size the scene is drawn at. The normals are those of the triangles, so a flat wall never shades itself. Skeletons, instances, sides and alpha cutouts are kept. Particles, glass, lines and sprites are left out, and no shadow map is drawn again.
2. The occlusion of those surfaces, at that same size, written beside the depth it belongs to.
3. Each material reads the four texels around its pixel and counts each one by how near its depth is to the pixel's own, so the shade of a wall does not leak onto the character in front of it.

It follows the size the scene is drawn at: the target's when another Post Effect is on, and the viewport's straight on the canvas, which under a fixed resolution is the letterbox. Like the bloom (ADR 0026), it is computed on every draw, not once per browser frame.

**It needs no target for the frame.** It is applied inside the materials, so `GamePost.active` does not count it: a scene with no other Post Effect is still drawn straight to the canvas.

**A scene without it pays nothing.** The targets are built the first time a frame has one. The hook is on only while the scene is drawn, by giving the renderer another `contextNode`, and three builds a material again when that changes. An intensity or a radius of 0 counts as off.

## Measured cost

The benchmark's indoor room (224,928 triangles, four PointLights with shadows) at 1920×1080, each frame timed until the GPU finished it, with other processes loading the CPU. Milliseconds, median / p95:

| | Frames of each | Without | With | Median difference |
|---|---|---|---|---|
| WebGPU, integrated AMD GPU (RDNA 2) | 180 | 25.7 / 28.9 | 29.4 / 36.6 | +3.7 |
| WebGL2, the same GPU | 180 | 28.6 / 33.3 | 33.4 / 64.5 | +4.8 |
| WebGPU, SwiftShader | 9 | 529.5 / 555.9 | 672.5 / 696.0 | +143.0 |

**The room is over the 16.7 ms of 60 frames per second on that GPU before any occlusion**, so these numbers do not show whether a scene that meets the target of #432 still meets it with the occlusion on. What they give is the price: about 4 to 5 ms of the 16.7.

## Considered options

- **Darkening the whole finished frame.** It needs no hook in the materials, but it would also darken lit torches, emissive things and sunlit corners. It was kept for the case where the first option missed 60 frames per second on the integrated GPU and this one did not. The room misses it with no occlusion at all, so that comparison could not decide anything and was not measured.
- **`GTAONode` with `DenoiseNode`.** Closer to the real occlusion, and more expensive; its noise would have to be fixed too. It was kept for the case where the captures of `SSAONode` looked clearly worse than acceptable. They showed no grain, no halo and clean edges.
- **Occlusion at the full size.** Four times the samples, for a shade that changes slowly across a surface. Rejected.

## Accepted risks

- **Turning it on or off live compiles the scene's materials again**, which can take longer than a frame. Avoiding it would make every 3D scene carry the read whether it uses it or not.
- **It is subtle where there is little Ambient Light.** In the indoor room it darkens a pixel by at most 15 levels of 255. An `intensity` up to 2 is there for that.
- **A material that writes its own final color** without three's lights takes no occlusion, though it casts one if it is opaque. One cut out by a color node of its own, and not by an alpha map or a color map, casts it whole.
- **What is off the screen, or hidden behind something, casts none**, as in any occlusion computed from the image.

## Consequences

The third-person end-to-end group checks its pixels on WebGL2 (`scripts/runtime-e2e-third-person-occlusion.mjs`), and unit tests build its shaders for both Render Backends, those of the passes that compute it and those of the materials that read it. That needs no GPU, but it does not compile them: only a browser does. The WebGPU end-to-end groups and the WebGPU benchmark run when the stage of #432 closes.
