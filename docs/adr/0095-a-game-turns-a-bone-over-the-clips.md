# A game turns a bone over the clips

A component with `updateAfter: ['Animator']` could turn a bone after the clips posed it (ADR 0029), but only while a clip moved that bone in every step: over a held pose, a finished clip or a bone with no track, the mixer does not write the bone again, so each step's turn was added to the one before.

- **One method.** `animator.setBoneTurn(bone, [x, y, z])` gives the bone a turn over the pose of the clips, until the next call for that bone; `null` takes it out. The bone is named as in `rootBone`: its original glTF name, joints only, the first in the tree.
- **The frame is the character's.** The angles turn around the axes of the entity that has the `Animator`, so «look to the left» does not depend on how the skeleton was made. They are radians in XYZ order, as the `rotation` of an entity in code. The frame of the bone is not offered.
- **From the parent to the child.** Several bones of one chain turn in the order of the tree, whatever the order the game gave them, so their turns add.
- **Put back, then turned.** In each update of the `Animator` the turned bones go back to what the clips left, then the fades and the mixer run, then the turns are applied, once. While clips are pending they are applied over the pose there is. Taken out, a bone is bit for bit as the clips leave it.
- **Under a change of the mixer.** three reads a bone as an action starts and writes it back as the last one of it stops. So `play`, `playLayer`, `stopLayer`, a rebuild and the end of a preview change the mixer over the pose with no turn, and what the change leaves on a bone is what the clips left there.
- **When it shows.** In the next update of the `Animator`: the same step when given before it, the next one when given after.
- **A ragdoll** takes the turned pose and is left alone; the last turn given holds once it is back.

From code only: no scene field and no editor control. A turn only: no place and no scale. A game that does not use it plays as before.

Accepted:

- Turning a bone that is above `rootBone` can also bend the travel of root motion (ADR 0046), which reads the live rotations of that bone's parents. Turning the root bone itself or what hangs from it does not.
- The frame is worked out from rotations alone, so a negative or uneven scale inside the skeleton can skew the axes of the turn.
- While the animation files load for the first time, the turn is on the bones, but `inspect_runtime` and `interpolate` do not follow the skeleton yet.
- On a bone with a turn, what the game also turns by hand after the `Animator` lasts that step.

Rejected: an additive layer (ADR 0073), which needs a clip and adds in the frame of the bone, and applying the turn as `setBoneTurn` is called, which could turn a bone twice in one step. Out: inverse kinematics, limits of a joint, looking at a point and smoothing over time.
