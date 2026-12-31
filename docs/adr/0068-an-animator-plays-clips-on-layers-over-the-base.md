# An Animator plays clips on layers over the base

> Amended by [ADR 0073](./0073-an-additive-layer-adds-its-clip-over-the-pose-below.md): a layer can add its clip to the pose below (#465). A layer also finds a bone that three renamed because the file repeats its name, by the name the glb gives it, and a rebuilt Model no longer plays again a one-shot that had ended. The rest of how a layer that replaces plays is as described here.

The `Animator` played one clip or one blend on the whole body (ADR 0033, which left masked layers out), so a character could not hold a shield up while its legs walked. Issue #460 adds layers: parts of the skeleton that play a clip of their own over what the rest of the body, the base, is doing.

**A layer is a name and the bones it starts from.** `layers.<name> = { bones, clip? }`, a record by name as `blends` is. Each bone takes everything under it, so the upper body is one name, `spine`, and not a list of twenty. The names are the ones the Model's glb gives its bones (`upperarm.l`), compared as three's loader keeps them, a name that the file repeats included (ADR 0073); for a Model of rigid pieces, which has no skeleton, they are its nodes', as in a bone map. `clip` is what the layer plays from the start. Without one it is silent, and its bones follow the base, until the game uses it.

**The game plays it.** `playLayer(layer, clip)` and `stopLayer(layer)` are methods of their own: `play`, `current`, `clipFinished` and the Clip Target contract still speak for the base alone, so the `StateMachine` drives the base as before and knows nothing of layers. A layer plays the clips of the Model and of its animation files, the converted ones included, never a blend. A one-shot that ends gives its bones back, and `layerFinished(layer)` is true from then until the next request to that layer. The Animator keeps the last request of each layer, a clip or none, so asking before the file loads, asking again on every step and a rebuilt Model all do what `play` does. A clip that no file has warns and leaves the layer as it was, asked for while the files load too.

**Its fades are the base's.** Each layer has an `AnimatorMix` (ADR 0033) where the body is one more source: playing a clip fades from the body into it, over the clip's own `fade`; stopping, or a one-shot's end, fades back to the body over the Animator's `fade`; and an interrupted fade leaves from the weights there are. `clips[name]` holds on a layer too, so a clip that must end there says `loop: false`, which is also how the base plays it.

**One mixer, and a weight.** A layer plays copies of the clips that keep only the tracks of its bones, on the Animator's one `AnimationMixer`. Three averages the actions that move a bone by their weights, and the base's add up to 1. So an action of the layer that should have the share `w` of a bone, with the share `b` left to the body, weighs `w / b`. At full weight `b` is 0, and a floor of 1e-9 stands in for it, which leaves the base a billionth of the pose. Nothing of the base changes: its actions, weights and order are the ones it has without layers. The layers' actions are scheduled before any of the base's and stay so while silent, disabled, because three runs the actions in the order they were scheduled and rounds in that order. That is why the bones out of every layer are bit for bit the base's, why a layer's that the base moves are too once it falls silent, and why the pinned digests stand. A bone that the layer's clip does not move follows the base.

**Root motion comes from the base.** A clip with `rootMotion` plays in place on a layer and moves nothing.

**A bone two layers take is the last declared one's**, even while that one is silent: with `torso` from the spine and then `arm` from the right arm, the right arm follows the base, and never `torso`, while `arm` plays nothing. It is decided once, as the layers are built, so no two layers mix with each other. Whoever wants the arm in both puts the clip on `arm` too.

**Where it is seen.** `inspect_runtime` adds `layers`, each with its `current` clip and its `weights`; an Animator with no layers has no such key. `validate_project` reports `invalid-layer` for a malformed one, `missing-layer-bone` for a bone the Model lacks and `missing-clip` for its authored clip; it does not see the names a game passes in code, which warn once at run time. The inspector edits the layers in a section of their own, as it does the blends. The edit-mode preview shows the base alone, and no layer is built there.

**Room for additive layers.** A layer is an object, so a mode is one more field of it, whose absence means what is written here. ADR 0073 adds it: `mode: 'additive'`.

Accepted, and not handled:

- While a layer fades between two clips that move different bones, a bone that only one of them moves is not at its share: it stays wholly, or too much, on that clip and jumps to the base, or from it, in one step. It happens between two clips in a row, and when a clip is asked for while another is still on its way out. A fade per bone would avoid it. Clips that move the same bones never show it.
- On a bone that the base does not move, the layer reaches its pose half way into the fade instead of at its end. There is no jump.
- A layer named with a whole number (`2`) counts as declared before the ones with other names, and numbers go from low to high, because JavaScript orders an object's keys so. Renaming a layer to a number in the inspector moves it the same way. It matters only where two layers take one bone: name those with words.
- A changed `layers` holds from the next build, as a blend's `points` do.
- Each layer prepares a copy of every clip of the Animator, since the game may ask for any: some memory and a little work per step, only where there are layers.

Out of this decision: additive clips (ADR 0073), layers in 2D (`AnimatedSprite`), nested layers, blends on a layer, IK and a state of the `StateMachine` that plays a layer.

Rejected: splitting the base's clips into masked and free parts and lowering the masked ones, which rebuilds every clip and blend of the base to reach the same weights; a second mixer for the layers, which has to save the base's pose before it runs and put it back after; and list order as a priority that a silent layer yields, which on a shared bone needs a weight per pair of layers.
