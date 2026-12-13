# A flipped 2D parent mirrors the frame its children hang in, and a path names a repeated bone

> Extended by [ADR 0062](./0062-a-2d-body-mirrors-with-its-entity.md): a Hitbox's, Solid's or DynamicBody's x offset and polygon mirror with its entity too, so a child's box no longer needs to be centered on its origin.
>
> Extended by [ADR 0063](./0063-an-isometric-parents-mirror-swaps-where-its-children-stand.md): in an isometric scene a mirrored frame swaps the logical axes of where its child stands, `(x, y) -> (y, x)`, the screen's mirror there, while the child's rotation and scale keep the x mirror below.

ADR 0050 left two gaps in parenting (issue #361). A top-down or isometric character turns west by flipping its sprite: the directional contract's `flip` fallback plays the east clip through its Animated Sprite's `flipX`, which mirrors the quad and nothing else, so a sword it held stayed on the side it faced before. And a bone was found by its name alone: a glb that repeats a name (two armatures, each with a `hand.r`) gave the first node, and the others, which three's loader renames `handr_1` and `handr_2`, could not be named.

**A flipped parent mirrors its children's frame.** A 2D entity whose Clip Target draws flipped (its `flipX`, which `setFlipX` and so the State Machine's directional mirror leave, now read through the Clip Target seam beside `setFlipX`) lends its children a mirrored frame: its own frame with its x axis negated, across its origin, the axis its sprite flips about. In the step its State Machine turns it west, then, a child's position mirrors across it (a sword at local `[0.5, 0.2]` stands at its parent's `x - 0.5`), its rotation mirrors (a blade raised 30° toward the parent's front stays raised toward its new front), and it draws mirrored: its world x scale is negated. That is how the platformer motor already turns its own entity (`scale.x = facing`), and its children already mirrored that way; a flipped sprite now mirrors them the same way. The child's local transform does not change: the mirror belongs to its parent's frame, not to the child.

- **The child's own flip.** A child whose own sprite is flipped, under a flipped parent, draws unmirrored: the two mirrors cancel. Its own flip stays its own Clip Target's and, for what it draws, still mirrors only its quad.
- **Nested children.** The mirror travels down. A grandchild hangs in its parent's world frame, which carries the mirror, so it crosses over too; and a child whose own sprite flips mirrors its own children across its own origin.
- **Writes and attaches.** A script's write to a child's world position is read in the frame its parent had when the child was last placed (ADR 0050's rule). Written after the parent turned, it is read in the mirrored frame: the child keeps its place there and crosses back when its parent turns back. Written in the step the parent turns, before the engine places the child again, it is read in the frame from before the turn, so it crosses over with the turn (a sword written at `x + 1` as its parent turns west stands at `x - 1`). An `attach` that keeps an entity where it stands reads its pose in the parent's frame as it is then, mirrored while the parent is flipped.
- **What does not mirror.** A Hitbox's or Solid's `offsetX` and `offsetY` were in world units whatever the node's scale, so an off-center box did not mirror with its entity, the platformer's own turn included: a child whose box should mirror kept it centered on its origin. ADR 0062 mirrors a body's x offset and polygon with its entity. A Solid child crosses through `moveSolid`, carrying and pushing what is in its way, as any move of its parent within the step does (ADR 0042). A 3D entity turns by its yaw: an Animator has no flip, so a 3D parent never mirrors.

An author writes nothing new: a child's local position is on the side the parent's unflipped art faces (east, for a character whose west is east mirrored), and it follows the parent around.

```json
{ "name": "Hero", "prefab": "characters/player", "position": [4, 2] },
{ "name": "Sword", "parent": "Hero", "position": [0.5, 0.2], "components": [{ "type": "Sprite", "props": { "texture": "src/art/sword.png" } }] }
```

**A path names a repeated bone.** `bone` names a node of the parent's Model by the name its glTF file gives it, as before, or by a **Bone Path**: names separated by `/`, the last the node's own and each one before it a node it hangs under, at any depth, in order. `"Squire/hand.r"` is the `hand.r` somewhere under `Squire`, and `"Knight/hand.r"` the other one. When several nodes answer, the child hangs from the first in the glb's tree order (a node before its children, children in file order). Each name compares as three keeps names (`handslot.r` and `handslotr` name one node), against the name the file gives the node, which three's loader keeps in `userData.name` beside its own renamed one; `handr_1` is a name the loader makes up, not one the file gives, so it names nothing. The engine walks three's graph under the parent, where only an object the loader named after a node of the file counts: the Model's `waica:model` group, its handle's root and the glTF scene's own group hold the nodes but are none of them, so a path never starts at the scene (`Scene/Armature/hand.r` names nothing). `validate_project` walks the glTF document's scene tree, which starts at the same nodes, and both match a node by the same rules (`firstBoneMatch` at run time, `boneMatches` in the check), so both find the same one. The engine reads a bone's path once, when the child is attached, and each node's name once, so a lookup that finds nothing yet (a Model loading, a path with a typo) allocates nothing as it looks again on every placement.

```json
{ "name": "Pair", "components": [{ "type": "Model", "props": { "src": "src/art/duel.glb" } }] },
{ "name": "Knight Sword", "parent": "Pair", "bone": "Knight/hand.r" },
{ "name": "Squire Sword", "parent": "Pair", "bone": "Squire/hand.r" }
```

**Validation.** `validate_project` warns `ambiguous-bone` when a bone names several nodes, and lists a path that names each one alone: one name above it then its own, the topmost first, else every name above it. Nodes no path tells apart (two siblings of one name under one node) are said to be so. A path no node lies at is an `unknown-bone`, as an unknown name was.

## Considered options

- **Flipping a child's own `flipX` when its parent flips.** Rejected: a `Sprite` has no flip; a child's own State Machine sets its flip on every turn and would undo it; the child's position would still need mirroring by hand; and the flip would have to be handed down to grandchildren. A mirrored frame does all four through the transform the engine already resolves.
- **Turning a 2D parent by a negative x scale, the platformer's way.** Rejected: the directional mirror belongs to the clip the State Machine plays (west is east drawn mirrored), not to the entity. The eight-way motors never write the node's scale, and the editor and the Runtime Snapshot read that scale as authored.
- **A per-child opt-out (`"mirror": false`)** for a child that must not mirror, such as a label. Left out: nothing asks for it yet, and a child that must read the same way round is better an Anchored Piece of the UI layer (ADR 0018).
- **Naming a repeated bone by three's renamed node (`handr_1`).** Rejected: the suffix is the loader's, counted over nodes, meshes and scenes in the order it loads them, never shown in the file or in Blender's outliner, and `validate_project` would have to replay the loader to check it.
- **An index (`hand.r#2`).** Rejected: an author sees the nodes as a tree, not in file order, and a path survives a re-export that reorders them.
- **A path of direct children only**, as Unity's `Transform.Find`. Rejected: a bone deep in an armature would need every bone above it written out (`Knight/root/hips/spine/chest/arm.r/hand.r`) where one name that tells it apart does.

## Consequences

`ClipTarget` gains the optional `flipX`, which `AnimatedSprite` already had. `@waica/engine` exports `boneMatches` (and `BoneTreeNode`), `gltfSceneNodes` and `GltfNode`. `validate_project` adds the warning `ambiguous-bone` and checks a bone against its glb's scene tree, so a node no scene holds, which three never shows, is no bone. A child of a flipped 2D parent reports a negative world x scale in the Runtime Snapshot, as the platformer's player always has. A bone written as three's renamed node (`handr_1`), which `validate_project` already refused, now names nothing and the child hangs from its parent itself; a bone whose glTF name holds a `/` is named by three's name, which drops it (`hand/R` is `handR`), since a `/` now separates a path.

Left out: an opt-out for a child that must not mirror; a Hitbox or Solid offset that mirrors with its entity (it stayed in world units, for the platformer's turn too, until ADR 0062); siblings of one name under one node in a glb, of which only the first can be named; the editor's bone field, still a text field (a path is written in it like a name).
