# A game chooses how far a sound is heard, and from where

A positional sound was full within 3 units of the camera and silent from 16 on, with no knobs on purpose. A game whose camera is far from its characters, such as one seen from above through a narrow lens, heard nothing, gave up `at` and worked each volume out by itself. The curve is no longer fixed (issue #570).

- **Two distances, for the game and for a sound.** `game.audio.distances` is the pair `{ referenceDistance, maxDistance }`, the names of `AUDIO_SPATIAL_DEFAULTS` and of the `PannerNode` of WebAudio. `play` takes either or both over the game's. The curve stays a straight line between them.
- **One listener.** `game.audio.listener` is an entity, or `null` for the camera. It is chosen for the whole game only. It moves where distance is measured from; the pan still follows where the source is on screen.
- **On the mixer, read on every pass.** Both live beside `master`, so a change reaches the sounds already playing with no new work per frame. The project's JSON does not have them.
- **As long as what they name.** The distances outlive scenes. The listener does not: its entity dies with the scene and it reads `null` again, so a game chooses it in each scene.
- **A value that makes no sense** warns once and is not used.

A game that chooses nothing sounds as before.

Accepted:

- The warning is given once for the game's pair, once for the listener and once for each uri. A second, different bad value there is not used either, and says nothing.
- A sound fading out does not follow a change of distances or of listener, so that the ramp is not cut.

Rejected: two separate properties for the game, which pass through a pair that makes no sense as one moves from 3 and 16 to 20 and 60, and a field in the project's JSON. Out: echo, walls that muffle, Doppler and other curves.
