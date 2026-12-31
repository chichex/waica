# Assets Ready is a promise beside a synchronous scene load

> Amended by issue #154 and [ADR 0028](./0028-3d-scenes-simulate-with-rapier.md): Assets Ready also waits for every glTF model requested through `game.assets` and, in a 3D scene, for the physics module while it loads. The Runtime Bridge's `assets` numbers count them too. Everything else here stands.

> Amended by issue #409: the texture cache no longer keeps every image for the whole life of the Game. It keeps each one until the game calls `game.assets.release()` for it, which frees an image nothing uses and forgets it, so asking for it again loads it again; one still in use stays, with a warning, and nothing is left pending. The engine still never evicts on its own, and models are never released. `game.assets.prepare()` stands beside `preload()`, which still only downloads; `prepare()` also uploads the image and compiles the sprite shader, and ADR 0024 says what each serves. Neither changes Assets Ready, which waits for downloads, not for the GPU. Everything else here stands.

> Amended by issue #447: the engine evicts one kind of image on its own, the one a 3D scene's Environment Light comes from, as `game.assets.release()` would. Its scene is its only expected user and it is large, so it goes with that scene: at once in `unloadScene()`, and in a `loadScene` that replaces the scene once the new one has its entities, unless both declare the same image. Everything else here stands.

> Amended by issue #481 and [ADR 0077](./0077-a-3d-scene-declares-its-sky.md): the images of a 3D scene's sky go the same way, and one that the sky and the Environment Light both show goes when neither does.

`loadScene` keeps spawning synchronously, and `game.assets.ready()` is a separate promise that resolves once every texture requested so far has loaded or has failed and been recorded; a host awaits it before its first frame, and a Run Session waits for it before reporting ready, after a `scene` operation and before every screenshot. We decided this so a scene load stays a plain, frame-exact operation (ADR 0006, ADR 0011) while pop-in becomes something a host or an agent opts out of instead of something they work around.

## Considered Options

Making `loadScene` itself asynchronous was rejected because it changes a public signature in six lockstep packages, the Runtime Bridge's `scene` operation and the editor's two call sites, and because a load that awaits the network no longer composes with frame-exact stepping. A cache with no readiness signal was rejected because it leaves the MCP unable to tell a half-textured screenshot from a finished one. Rejecting the promise on a failed image was rejected because a missing PNG would then hang or break a host that awaits it; as audio already decided for sounds (#67, CA-9), a failure is recorded and counted instead.

## Consequences

Readiness is relative to the moment it is awaited: a later spawn that requests new art reopens it until that art settles. The Runtime Bridge reports `assets: { pending, loaded, failed }` in its metadata under the `'assets'` capability, and Run Session readiness and screenshots take as long as the images do, bounded by the session timeout. Textures are the second subsystem, after audio, whose browser dependency reaches the engine through an injectable seam (ADR 0013).
