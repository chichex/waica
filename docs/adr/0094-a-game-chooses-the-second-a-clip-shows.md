# A game chooses the second a clip shows

A clip of an `Animator` (ADR 0029) advanced by itself, at the `speed` it was given as the Model loaded. A game could not start one in the middle, hold it at a point, nor make one part slow and another fast, without writing the actions inside the Animator.

- **One primitive.** `setClipTime(second)` holds the clip that plays at that second, until the game gives another one; `setClipTime(null)` gives it back to its own advance, from where it is. `play(name, { at })` starts a clip at a second, with its fade. `clipDuration(name)` says how long a clip lasts. A curve of speeds is the game's to write with them.
- **Who moves the clip.** While held, the game: the Animator still fades into it and out of it, adds its layers and interpolates (ADR 0074). A `play`, of that clip or another, and a state that is entered let go of it; when another clip takes its place, it stays still while it fades out. A turn that resolves to the same clip does not, also while a changed `animationFiles` loads.
- **When it ends.** A held clip never finishes, a one-shot at its last second included: no `clipFinished` and no `clip:end` until it advances by itself again.
- **How the root travels.** With root motion or root turn (ADR 0046), the entity travels what the root does between the second shown and the new one, forward or back, and no lap of a loop is guessed. Placing a clip as it starts, before its first step, moves nothing.
- **When it shows.** In the next update of the Animator: the same step when given before it, the next one when given after.
- **The base alone.** `at` and `setClipTime` are for a clip of the base: a blend warns once and changes nothing, and layers are left as they are. `at` places a clip that starts, or that has taken no step yet, and never makes a sounding one jump. A finished one-shot is the exception: `play` starts it over, at 0 or at `at`.
- **A second that does not fit.** One outside the clip is brought to its start or its end; one that is not a finite number warns once and changes nothing, as `setParam` does.
- **While clips are pending** there is one request, with its clip, second and hold together. Only the game changes it, and a rebuilt Model takes the clip that played, and the second it is held at, when the game asked for nothing since.

From code only: no scene field, editor control or `StateMachine` option. A game that uses none of it plays as before.

Accepted: a root turn of more than half a turn in one step goes the short way round; a held clip that fades out stays still; and a clip asked for that no file has, while files load, leaves the one that played to start over, not held.

Rejected: writing the action's `timeScale` (the game would have to turn a second into a rate each step, and could not hold an exact one), and fading a clip into another moment of itself, which is left out.
