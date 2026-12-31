# An additive layer adds its clip over the pose below

A layer of the `Animator` replaced the pose of its bones (ADR 0068), so a flinch, a lean or a breath that should go on top of whatever the body is doing needed a whole clip for each case. Issue #465 adds a mode in which a layer adds its clip to the pose below: the character flinches and keeps running.

**It is a mode of the same layers.** `layers.<name> = { mode: 'additive', bones?, clip?, reference? }`. A layer without `mode` replaces, as before. Names, `playLayer`, `stopLayer`, `layerFinished`, `clips[name]`, fades, one-shots and the order of declaration are the ones of ADR 0068. Without `bones` it adds on the whole body; that is said by leaving the field out, and never by an empty list, which stays malformed, so a list left empty by mistake does not move everything. Any other `mode` is malformed too, and the layer does not play: a typo does not end up replacing the pose.

**What it adds is a difference.** Each key of the clip is measured from a reference pose, in the frame of the bone: a turn after the turn of the pose below, a sum in place and in size. The reference is the first frame of the clip that `reference` names or, without one, of the clip itself. A clip that starts in the character's neutral pose needs nothing else; one that holds a pose from its first frame, such as a guard, adds nothing until it names what it is measured from. A bone that the reference clip does not move, and every bone when no file has that clip (which warns once), is measured from the clip's own first frame. On a layer that replaces, `reference` is not read.

**The game sets its weight.** `setLayerWeight(layer, weight)` goes from 0 to 1, starts at 1 and brings a value outside to the nearest of the two. It holds until the next call: through a stop, another clip and a rebuilt Model. The fades are multiplied by it. At 0 the pose is the one below, bit for bit on every bone that the base moves. Only an additive layer has one; on another, or with a value that is not a finite number, the call warns once and changes nothing. A layer that replaces keeps the weights of ADR 0068.

**It adds to what is declared before it.** That is the base, its blends included, the layers that replace and the other additive ones. It takes no bone from them: a bone of two layers is still the last replacing one's. A layer that replaces and is declared after it covers it, by its own weight, on the bones that it takes; on the rest the additive one shows whole.

**three adds.** The clips are copies that three's `AnimationUtils.makeClipAdditive` turned into differences, played by the Animator's one mixer. Around it, `additive-clip.ts` does three things that it does not: it leaves the clip it is given as it was, it measures the tracks that the reference lacks, and it turns the tangents of a glTF cubic spline with its keys. Without the last one the pose is right on the keys and wrong between them. A difference is made once for each track and reference, so the characters that share a file share it.

The mixer adds after every average, whatever the order of the actions. So the order of declaration is kept with weights: a clip's tracks on the bones that a later layer replaces are an action of their own, weighed by the fade, by the layer's weight and by what that later layer leaves to the pose below. That is why every layer takes its step of fade before any of them is weighed.

**Root motion comes from the base**, as in ADR 0068. A clip with `rootMotion` moves nothing on an additive layer, and its root adds no travel on x and z. With a `reference` whose root starts in another place, it adds that distance, the same in every frame.

**Where it is seen.** `inspect_runtime` adds `mode` and `weight` to an additive layer and to no other. Its `weights` are the fades alone, so without `weight` a layer that the game brought to 0 would read as playing. `validate_project` reads a layer as the runtime does: `invalid-layer` for a mode there is not, for `bones` that are there and are no list of names, and for a `reference` that is not text on an additive layer; `missing-clip` for its reference too. The inspector has a select for the mode and, on an additive layer, one for the reference.

**What the review of #461 left open** is settled here, for every layer:

- A layer finds a bone by the name that the glb gives it even when three renamed it because the file repeats that name, as an entity that hangs from a bone does (ADR 0060). The name that three gave it is looked for after that, so a scene that uses it still works. Of several bones with one name, it takes the first in the tree. Bone maps still pair by three's names.
- A one-shot that ended is over: a rebuilt Model does not play it again, whether the game or the scene asked for it, and `layerFinished` is true again as soon as the clips are there. While they load it says false, as `clipFinished` does.
- A layer takes only the nodes of its own Model. That was already so, because an entity that hangs from a bone is placed by the engine and is no child of it in three's scene. It has a test now.

Accepted, and not handled:

- While a later layer that replaces fades in or out over an additive one, the pose on their bones is not exactly the one of adding first and replacing after, since turns do not commute. With that layer at 0 and at 1 it is.
- Where a later layer plays a clip that does not move one of its bones, the additive layer does not show on that bone either. Declaring the additive one last avoids it.
- On a bone that the base does not move, an additive layer that goes back to 0 may leave the rest pose a rounding away.
- While a layer fades between two clips, the turns are added in the order the files have the clips.
- `validate_project` reports `missing-layer-bone` for a bone written with the name that three gave it (`handr_1`), though the runtime finds it: the name to write is the glb's.

Out of this decision: a weight that the game sets on a layer that replaces, additive clips in a blend or by a parameter, IK and 2D.

Rejected: a second mixer that adds over a finished pose, which has to save the pose of the base before it runs and put it back after; a frame number for the reference, when a clip with that frame first says the same; and letting an additive layer own its bones as the others do, which would take them from the layer below instead of adding to it.
