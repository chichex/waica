# A 3D scene is drawn between its last two steps, positions and rotations

> Amended by [ADR 0074](./0074-a-skeleton-is-drawn-between-its-last-two-poses.md): the skeleton of an animated Model in view is drawn between its last two poses too, and the third-person demo and new third-person projects turn the option on.

With `GameOptions.interpolate`, a 2D scene was drawn between its last two Simulation Steps (issue #411, [ADR 0014](./0014-simulation-advances-in-fixed-steps-and-drops-lost-time.md)), and a 3D one always on the last. On a 144 Hz display a 3D character and its camera moved in visible jumps (issue #464, first half of item B4 of #432). The same option now covers 3D scenes, by the same rules: it is off by default, only the picture changes, and what is seen is up to one step late.

**It is the 2D circuit with more to measure.** Each step measures how far every entity and the scene camera moved. A draw takes back the part of that motion its frame has not reached, then puts the exact numbers back. In 3D the motion has z and a turn too. A 2D scene keeps measuring x and y alone. What cuts in 2D cuts in 3D by the same path: `entity.markTeleport()`, a respawn, a scene load, a restored Save, a new entity and `game.placeSceneCamera()`.

**The turn is kept as a difference, from the end of the step to its start, and goes the short way.** Like the distance, it is taken from where the entity is when the frame is drawn, so something turned in a pause or in `onFrame` is drawn as it was put, as long as it stood still in the last step.

**A child moves in the frame of its parent.** Its own motion is taken back there, and the parent's comes with the frame, so a child on a turning parent goes round with it. A child with a Rigid Body is the exception, because Rapier moves it in the world (ADR 0050). A child that passes to another parent, or to another bone of the same one, or that gets or loses a Rigid Body, cuts: two places measured in two frames have no path between them.

**The camera is drawn at the moment the entities are.** Its position and rotation are taken back by the same fraction, so the character it follows stands still on the screen. The Orbit Camera cuts when what it follows teleports. The shake is added over the place in between.

**What the game reads next is the same, bit by bit.** Writing a three `quaternion` computes the `rotation` angles again, and writing the angles computes the quaternion: either can come back a hair off, or as other angles for the same turn. Characters add to `rotation.y` on each step, so that would add up. A draw puts back the angles, and then the quaternion if the angles did not give the one that was there: one of the two was the source of the other. It also computes again the world matrices of what it moved, because a ray of three's reads them as they are. That is one more pass over those objects per frame.

**Lights, shadows and particles follow what is drawn.** A light hangs from its entity's node, and every shadow map is placed at each draw, after the entities. The turns of a scene with `maxLights` (ADR 0067) are still chosen after a step, from the exact places. A `ParticleEmitter3D` shows its particles where they were at the moment of the frame, by the rule of the 2D one.

**`inspect_runtime`, a Run Session and the editor's edit mode stay on the last step,** as in 2D: the same request gives the same picture.

## Considered options

- **Keeping each entity's previous pose and mixing the two.** ADR 0014 rejected it for positions: what moves outside a step would be drawn away from where it was put. The same holds for a rotation. Rejected.
- **Moving the camera along the arc of its orbit.** It would keep a turning view exact, but only for the Orbit Camera, and a wall or the wheel also change its distance. Position and rotation work for any camera. Rejected.
- **Drawing again only the shadow maps of what moved.** Every map in use is already drawn in each frame, so nothing lags, and skipping some would be an optimization of its own. Left out here; ADR 0090 does it, and what is drawn between two steps counts as moving.

## Accepted risks

- **Skeletons kept the pose of the last step** until ADR 0074, which draws the poses in between. Those of a character out of the view still do.
- **The camera goes straight between two places of its orbit.** At 10 degrees in one step, which is a very fast turn, it comes 0.4 % of its distance closer, and the character moves about half a pixel in a view 360 pixels high.
- **A limit of lights set while the game is paused** makes its first choice from the drawn places, less than a step away. The next steps choose from the exact ones.
- **What is attached with `keep: 'world'` to a bone whose Model is still loading** can slide for one step when the bone appears.
- **Particles with `space: 'local'` and `destroyMode: 'drain'`** jump forward once, by up to one step of their entity's motion, when it is destroyed while it moves. Until then they are drawn around its drawn place, and they pass to the world around its exact one, which is where they are with the option off. The 2D emitter does the same.
- **Scale and the camera's `fov`** change once per step, as scale and zoom do in 2D.
