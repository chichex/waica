# An idle kinematic body gets out of a wall

A kinematic body that a spawn, a teleport or a save put partly inside a wall stayed in it until it walked out (issue #459). ADR 0057 had turned off Rapier's push out of what a body overlaps, because it misread a large box and sank the body into its floor, and it did not get the body out of a wall either. The engine now does it.

**When.** On a step that asks for no move on x and z (no more than the 0.00001 Rapier's controller treats as none) and does not rise. A character that stands still under gravity asks to fall on every step, and that counts as idle. A body that walks, or that rises from a jump, moves as before.

**What pushes it out.** What stops its walk and stays put: every solid collider without a `RigidBody`.

- `layer` and `collidesWith` do not count, because a walk ignores them too. The third-person Knight's and Skeleton's masks name only each other, and they have to get out of the level's walls.
- Sensors, dynamic bodies, other kinematic bodies and solids that hang from a body push nothing out. A solid its own body carries would follow it and push it forever; moving platforms are a later issue.
- Only sides count: a surface within `maxSlope` of up is ground, which ADR 0057's snap lifts the body out of, and one within `maxSlope` of down is a ceiling.
- The body overlaps a solid from 0.001 deep. The controller keeps 0.01 between them, so touching a wall is not overlapping it.

**Which way.** Always level, so the way out never sinks the body into its floor or throws it up. The walls are read from where the snap lifted the body out of its floor.

- Rapier's contact query says which side of each wall is nearest. That is the side the body's centre is on, or the nearest one when the centre is inside.
- How far that side is comes from casting the body back onto the wall from outside, which reads a large box right. ADR 0057 found the contact query misreading one now and then, with a way out that is not there; a cast that starts in the same solid shows it.
- With several walls, each adds only what the ones before it left to go, the deepest first. When that leaves the body in a wall, it tries the two directions along the deepest one. That is how a body gets straight out of two aligned stretches of one wall whose joint is the nearest side of both.

**How it moves.** The way out goes through the character controller like a `displace`, so another wall in the way stops it. It is all or nothing: the body moves only if it ends in no wall, 0.01 from the one it left. It loses its fall speed, and `linearVelocity` does not show the move: 0.06 in one step would read as 3.6 units per second and could start a walk clip.

**With no way out**, buried or squeezed between two walls, the body stays exactly where it is. It does not fall either, since gravity would take it down inside the solid. Nothing is remembered between steps, so it does not shake, and it gets out as soon as something moves it or it walks.

**A low wall is not a floor.** The snap lifts a body out of the solid under its centre, so it would lift one onto a wall lower than its head. When the body can get out of that solid sideways and its feet stand on something else, the solid is a wall and the snap does not climb it. A body sunk into a tiled floor beside a joint has nothing else under its feet, so it is lifted as before.

**Consequences.**

- Each idle kinematic body costs one more shape query per step. Contacts and casts are read only when it overlaps something.
- An idle body in the side of a step that the snap used to lift onto it gets out sideways when that is shorter.
- Scenes where no idle kinematic body overlaps a wall move exactly as before.

**Known limits**, accepted rather than given a mechanism:

- Beside a wall that leans over it, or under a lintel, the body may stay in until it walks when no level move frees it.
- A body without gravity whose head is in a ceiling stays there.
- With its centre inside a thin wall, the body leaves by the nearest face, whichever side it came from.
- In a very closed corner the way out may not free it, and it stays.
- A body with no way out that is made to rise stays where the rise ends, as long as it is still in the walls there.
- It may end overlapping another kinematic body, which still does not separate from it, and it pushes dynamic bodies in its way as a walk does.
- A solid that hangs from a group without a `RigidBody`, moved by a script into an idle body, pushes it.

Rejected:

- **Rapier's own push.** ADR 0057 says why.
- **Respecting `layer` and `collidesWith`.** A body would stay in walls that stop its walk.
- **A field to turn it on.** No scene wants a body stuck in a wall.
- **Spreading the way out over several steps.** It needs state between steps, and the distance is short.
