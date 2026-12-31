# A skeleton is drawn between its last two poses

With `GameOptions.interpolate`, a 3D scene drew its entities and its camera between the last two Simulation Steps ([ADR 0071](./0071-a-3d-scene-is-drawn-between-its-last-two-steps.md)), but a character changed its pose once per step: above 60 Hz its body moved smoothly and its limbs in jumps (issue #469, second half of item B4 of #432). The same option now draws the skeleton of each animated Model between its last two poses.

**The pose that is drawn and the pose the game reads are two.** The bones, `poseHash` and what hangs from a bone are the ones the step left, bit by bit the same with the option on or off: in `onUpdate`, in `onFrame` and after the draw. Only while a frame is drawn do the bones stand in between, and then the exact numbers come back.

**It is the circuit of the entities, once per node.** Each step measures how far every node of the Model's clone moved and turned in its parent's frame. A draw takes back the part of it the frame has not reached, the short way. All the nodes count, not only the bones: that covers a Model of rigid pieces, a bone that the game turns by code and any node something hangs from. The bones go back before the children are placed, so a sword is drawn in the drawn hand.

**A pose that does not follow from the one before is drawn as it is**, and the next step goes in between again. That is what `entity.markTeleport()` and everything else that cuts the entity do, a clip that enters with no fade, on the body or on a layer, a finished one-shot that starts over, and a Model that is built again. A cut of the clip is not a cut of the entity: a character that runs keeps moving evenly as it changes clips. The cut counts in the step where the mixer moves the pose, not when `play` is called: a `play` that comes after the Animator's turn changes the pose in the next step.

**Only a skeleton in view is measured.** A step begins by asking whether three would draw some mesh of the Model: it is not hidden, and it has `frustumCulled` off or its sphere touches the camera's frustum. With no mesh in view the step reads no bone and no frame poses any. When the character comes back, the first step it begins in view is already drawn in between. A skinned mesh that three has not drawn yet has no sphere and counts as out of view, because measuring it in another pose would change what three culls and what a ray of the Pointer hits.

**The third-person demo and new third-person projects turn the option on.** The other archetypes do not, and existing projects keep their `src/main.ts`.

## Measured cost

100 characters of 41 bones, as many as the demo's Knight has, all of them turning, in Node 24 with no GPU. Median milliseconds for all the characters together, their entities included:

| | Per Simulation Step | Per frame |
|---|---|---|
| In view | 0.20 | 1.0 |
| Out of the view | 0.03 | 0.01 |
| Hidden | 0.02 | 0.01 |

With the option off none of this runs.

## Considered options

- **Asking which meshes the last frame drew**, instead of testing the frustum. It needs a hook on every mesh, takes the shadow pass for the camera's, and cannot be tested without a browser. Rejected.
- **Cutting a skeleton that leaves the view.** It would go through every bone of what nobody sees, and it would come back with one step more without going in between. Rejected.
- **Cutting the entity along with the clip.** A character that runs would jump in place at every change of clip. Rejected.

## Accepted risks

- **A character out of the view whose shadow is in it** moves that shadow 60 times a second. The same goes for a visible weapon that hangs from a hidden body, as in first person.
- **A character that comes into view in the middle of a step** is drawn as it stands until the next one. One that three had never drawn waits one step more.
- **A layer that cuts** leaves the whole skeleton as it stands for that step, not only its bones.
- **A looping clip whose end does not match its start** goes through that jump in one step. Cutting at every lap would make the loops that do match jump.
- **A bone that the game moves at once by code** goes through that jump in one step, unless the game calls `entity.markTeleport()`. So does a bone that three puts back in its rest pose because a clip with no fade, asked for after the Animator's turn, does not move it.
- **A bone that the game turns in `onFrame`, and an Animator also moves,** shakes: the step takes what the hook wrote as the start of its motion. It has to be turned in `onUpdate`, after the Animator.
- **The scale of the bones and the morph targets** change once per step, as an entity's scale does. The weights of the morph targets are in the mesh, not in the skeleton, and would need a path of their own.
