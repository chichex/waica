# A kinematic body finds its own ground

> Amended by [ADR 0069](./0069-an-idle-kinematic-body-gets-out-of-a-wall.md): an idle body that overlaps a wall now gets out of it by itself, and the snap no longer lifts it onto a low wall it can get out of sideways, when that wall is taller than a step. Everything else here stands.

ADR 0028 moves every kinematic body through Rapier's `KinematicCharacterController`, which "snaps to the ground". Issue #336 found a capsule sinking into the floor while it walked diagonally. Two parts of that controller misread a large box under a capsule, and the engine now does their job itself.

**What sank it.** The package is `@dimforge/rapier3d-deterministic-compat` 0.21.0, which is Rust Rapier 0.36 on parry 0.31 and the newest on npm. Its controller works like this:

- After every move that does not rise, it snaps the body down by casting its shape with a target distance of its skin (0.01). parry's cast misreads a large box when it starts within that distance of it: it misses the box, or hits it far lower with a horizontal normal. Positions on the x = z line are the worst. Each misread lets the body sink a little.
  - On the engine's 40 × 40 test floor, a 1.8-tall capsule walking along x = z sank: its centre went from 0.43 to 0.08 in 300 steps, where it rests at 0.91.
  - The third-person Knight, crossing the blank scene's 24 × 24 ground corner to corner holding down and right, ended 0.22 under it and not grounded.
  - The demo's 4 × 4 floor tiles read right, so the demo never showed it.
- When the body asks for no move, the controller pushes it out of whatever it overlaps, by up to a quarter of its height. Beside a large box it reads an overlap where there is a hair of gap. It pushed a 1.8-tall capsule, at rest 0.0001 above the floor, 0.45 into it. The body then fell and popped back out over ten steps, so a capsule authored exactly on its floor did a real fall and rise at spawn.

Neither part depends on autostep. With the snap disabled, the walk stays on the floor.

**The engine's own snap.** The controller now runs with its snap off, and a body that asks for no move does not call it. After the controller resolves a move against walls, steps and slopes, the engine casts the body's own collider straight down from where the move leaves it. The cast:

- uses a target distance of 0, which reads a large box right;
- starts 0.25 above the body, because a cast that starts inside what it meets misreads it, and so that a body sunk up to 0.25 into its floor (a spawn or a teleport a little inside it) is lifted out;
- starts where the body is instead when the lifted collider starts inside something above the body, such as a ceiling just above a head.

**Deeper than the lift.** A spawn or a teleport can put a body deeper into its floor than 0.25, for example a position written for an origin at the feet given to a capsule whose origin is its centre. A cast that starts inside the floor misses it or hits it wrong: it found nothing under a capsule 0.3 deep. So when the lifted cast finds nothing, or starts inside something, the engine reads the vertical through the body's centre with rays, which read a large box right:

- A ray down from the centre finds the top of a floor the body's bottom is below.
- From a centre inside the floor, a ray up finds where it leaves it.

Neither ray goes farther than the body reaches below its centre. The body then snaps up out of the floor on its first step, from any depth less than its own height; Rapier's push got it out on the third step from 0.3 or 0.5 deep, and on the seventh from 1.0. A box the body overlaps from the side is not under its centre, so the body is not lifted onto it. Only when the rays find no floor does the cast start where the body is.

The first surface it meets that faces up is what holds the body:

- **The snap.** If the body had footing as the step began (something facing up within the skin plus 0.05, Rapier's own reach for it) and does not ask to rise, the engine moves it to 0.02 above that surface, as long as that is no more than `snapDistance` below. That is a step down, a slope down or an edge the body walks off, which it hugs as Rapier's snap did.
- **Grounded.** The body is grounded on that surface within 0.04 of it, when the surface is within `maxSlope` of up and the body does not ask to rise. A jump slow enough to stay within 0.04 for a step or two is still a jump, so a second `jump()` waits for the landing.

A body starts each scene, and each teleport, by looking for footing before it moves.

**Twice the skin.** A body rests 0.02 above its ground, twice the controller's skin. At the skin itself, the controller's own casts along a large floor start within the distance they keep from it and hit the floor they slide over. That nudged the body up a little at a time and, now and then, stepped it onto a step that is not there. At 0.02 those casts clear the floor.

**Consequences.**

- A kinematic body rests 0.02 above its ground instead of about 0.01. A test that pins a kinematic body's height, or a digest of its position, moves by as much. The root-motion determinism digest of ADR 0046 moved.
- A capsule authored exactly on its floor stands still from its first step. One spawned or teleported inside its floor, less than its own height deep, is out of it on its first step.
- On a ledge, behavior is what it was. The body walks off a 0.15 ledge onto the floor with one step in the air, and with a `snapDistance` of 0 it falls instead.
- An idle body that overlaps a wall is not pushed out of it by this decision, and Rapier's push did not get it out either. ADR 0069 gets it out; one with no way out stays, usually not grounded, until it walks out.
- Each kinematic body costs one more shape cast per step: two under a low ceiling, and one more after a teleport. In the air, or sunk into its floor, it also casts two or three rays.

Rejected:

- **A newer Rapier.** 0.21.0 is the newest on npm.
- **Keeping Rapier's snap and correcting after it.** The engine cannot tell a misread from a real step down without its own cast, and that cast is this decision.
- **Turning off the snap and nothing more.** The body would leave the ground on every step down and every slope down. Walking off a 0.15 ledge with no snap puts it in the air for ten steps instead of one.
- **Rapier's contact query for a body sunk deeper than the lift.** It gives the depth and the way out, but it misread 2 of 6561 positions of a capsule 0.9 deep in the blank scene's 24 × 24 ground (a horizontal way out, 0.9 off), and a body that stands still would read the same misread every step.
- **Splitting a scene's ground into tiles.** The bug is in the engine, so every project's ground would need the workaround, and the blank scene is what a `start:blank` project gets.
