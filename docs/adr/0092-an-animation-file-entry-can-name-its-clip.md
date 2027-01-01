# An animation file entry can name its clip

An `Animator` took the clips of its `animationFiles` (ADR 0029) by the names they have inside the files. Libraries export every file with the same one, such as `mixamo.com`: with two such files the first one wins and the other's clip cannot be played, and the only way out was to open the files and rename the clips.

An entry can now name its clip, `{ file, as }`, alone or beside a `boneMap`:

```json
"animationFiles": [
  { "file": "src/art/trot.glb", "as": "trot" },
  { "file": "src/art/gallop.glb", "as": "gallop" }
]
```

- **The name takes the place of the file's.** `play`, `initialClip`, `clips`, `blends`, `layers` and a state use it, root motion and root turn included, and the name inside the file no longer counts for that entry. A name that is taken follows the rule of ADR 0029: the Model's clip, else the first file's.
- **Only for a file with exactly one clip.** In a file with several, one name says nothing about which clip it is for: the clips keep their names, the Animator warns once and `validate_project` reports `animation-clip-name-ignored`. Naming several clips of one file is left out.
- **The shared clip is never changed.** The cache of `game.assets` hands the loaded clip to every character, so the Animator renames a copy that shares its tracks, as it joins the clips. Two characters can name the clip of one file differently.
- **One rule for three readers.** The engine, the validation and the editor decide the names with `animationClipNames`.

The editor gets no control to write `as`: it is written in the JSON, and the editor offers the new names and keeps `as` as it edits the list. Changing the file of an entry keeps its `as`, which then names the clip of the new file.
