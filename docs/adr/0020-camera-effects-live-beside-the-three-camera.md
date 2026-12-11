# Camera effects live beside the three camera, not on it

> Amended by [ADR 0027](./0027-a-scene-declares-its-space.md), [ADR 0030](./0030-the-editor-edits-3d-scenes-through-its-own-view-camera.md) and [ADR 0031](./0031-the-perspective-camera-orbits-a-followed-entity.md): `game.camera` is the camera the live scene draws with, a `THREE.OrthographicCamera` in a 2D scene and a `THREE.PerspectiveCamera` in a 3D one, or the view camera a host sets over a 3D scene with `game.cameraRig.setViewCamera` (the editor's, ADR 0030). The shake moves a perspective camera too, along its own right and up axes and only while drawing. Everything else here stands.

> Amended by [ADR 0040](./0040-a-pixel-perfect-scene-draws-from-whole-pixels-of-its-frame.md): in a pixel-perfect scene the camera is drawn from its center plus the shake offset moved onto whole frame pixels, put back after the draw the same way; the base center is still never snapped.

`game.camera` stays the raw `THREE.OrthographicCamera`, and shake, fade and flash live in a separate service, `game.cameraEffects`. The effects never write into the camera's base position: follow, deadzone and limits compute a base center, and the shake offset is layered on top only when drawing, so smoothing never feeds on its own jitter. We chose this because the editor and existing projects read and write `game.camera.position` directly, and the effects have to compose with follow and clamping instead of fighting them.

## Considered Options

Replacing `game.camera` with a wrapper that owns `shake()`/`fade()` — the API #74 first sketched — was rejected: it breaks the editor's viewport code and every consumer that treats `game.camera` as a three camera, across six lockstep packages. Writing the shake offset straight into `camera.position` was rejected because `stepSceneCamera` damps from the previous position, so the jitter would leak into the follow.

## Consequences

Code that moves `game.camera` by hand moves the base, and effects still apply on top. A fade is session-scoped and survives a scene change (ADR 0011); shake and flash are scene-scoped. Punch-zoom, deferred, would also belong to `game.cameraEffects`, not `setViewHeight`.
