# Sprites batch in order-preserving runs

> Amended by [ADR 0041](./0041-tall-tiles-stand-up-as-y-sorted-sprite-batch-quads.md): a Tilemap's Tall Tiles are drawn through the Sprite Batches too, one instance per quad, and fall back to one mesh per quad with `render.batch: false`. Everything else here stands.

> Amended by issue #409: a batch that `game.assets.prepare()` readied outlives its scene. It keeps its material, its uploaded texture and one mesh that is never drawn, because three frees a compiled shader with the last mesh that uses it; its instance buffers still go with the scene. `game.assets.release()` or the Game's disposal frees it. The uploaded texture serves what shows the image with that `pixelArt`, batched circles apart (issue #428, below); the compiled shader serves only what batches. Everything else here stands.

> Amended by issue #428: what draws an image without batching — a sprite under `render.batch: false`, a Tilemap's floor, an emitter's particles — draws the texture of that image's rectangle batch instead of a clone of its own, because three uploads each `Texture` object apart. Each one counts as a member of the batch while it shows the image, and none writes on the texture: a sprite with a mesh of its own cuts its frame in its quad's UVs. A batch that only lent its texture is freed when the last one that shows it is gone; one that drew sprites still waits for its scene's end, so an effect that comes and goes does not upload its image again on every hit. The shape stays in the key, so a batched circle with a texture uploads it apart. Everything else here stands.

> Amended by issue #410: when a scene is loaded over another, the old one's batches and instance buffers do not go with it. They wait until the new scene has drawn and run 60 Simulation Steps, so what both show is neither uploaded nor compiled again; then the batches the new scene neither holds nor has drawn are freed, and the buffers it has not drawn with. One it does draw with keeps the size it had grown to. A third scene loaded over one that has drawn frees what still waits. An `unloadScene()` with no load behind it, and the Game's disposal, release the instance buffers with their scene as before, those of a prepared batch included. Everything else here stands.

Every Sprite and AnimatedSprite is drawn through a Sprite Batch by default: each frame, sprites are ordered by depth exactly as before (layer bands, then y-sort), and each run of consecutive sprites that share a batch key — texture, pixel-art filtering, shape, and for animated sprites the sheet — becomes one instanced draw with its own render order. A sprite of another key in between ends the run, so batching never changes what is drawn in front of what. A scene can opt out as a whole with `render.batch: false`, which restores one mesh per sprite.

## Considered Options

Batching purely by key and letting the depth buffer order sprites (with an alpha test discarding transparent pixels) was rejected: it would maximise batching but change semi-transparent and antialiased edges in every existing game. Making batching opt-in per scene or per sprite was rejected because the measured cost — one draw call per sprite, over the 16.6 ms budget at 5000 static or 2000 animated sprites on the benchmark host — would stay the default for every author who never turns it on.

## Consequences

The gain depends on how interleaved a scene's keys are in depth: a scene of one texture draws in one call, while a top-down scene that alternates many textures by y gains little. The per-sprite mesh path stays in the engine because the opt-out needs it. Instance buffers reuse freed slots and are released with their scene.
