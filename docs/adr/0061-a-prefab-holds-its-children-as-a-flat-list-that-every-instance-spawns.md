# A prefab holds its children as a flat list that every instance spawns

ADR 0050 let an entity hang from another, but a prefab could not hold children. The third-person demo's Gate skeleton held its sword as three scene entries hung from it: an empty grip, a blade and a guard. No other skeleton had one, a spawned skeleton got none, and giving one to another skeleton meant copying the three entries by hand. Issue #362 lets a prefab hold child entities, and every instance of it spawns them.

**The prefab file.** `children` is a flat list beside `components`, as a scene's `entities` are (ADR 0050). Each child has a `name`, unique within the prefab. It may name the child it hangs from with `parent`; without one it hangs from the prefab's root. It may hang from a `bone` of what it hangs from: the root's Model for a child of the root, the other child's Model otherwise. Its `position`, `rotation` and `scale` are local, and it holds its own `components`:

```json
{
  "waicaPrefab": 1,
  "type": "character",
  "components": [{ "type": "Model", "props": { "src": "waica:tp-skeleton-warrior" } }],
  "children": [
    { "name": "Sword", "bone": "handslot.r" },
    { "name": "Blade", "parent": "Sword", "position": [0, 0.6, 0], "scale": [0.07, 0.9, 0.025], "components": [{ "type": "Model", "props": { "shape": "box", "color": "#a7adb4" } }] },
    { "name": "Guard", "parent": "Sword", "position": [0, 0.12, 0], "scale": [0.28, 0.05, 0.06], "components": [{ "type": "Model", "props": { "shape": "box", "color": "#6b5a3e" } }] }
  ]
}
```

A child holds its own components only. It has no `prefab`, `overrides`, `childOverrides` or `folder`: a prefab inside a prefab is left out, the engine ignores a child's `prefab`, and `validate_project` reports it.

**Spawning and despawning.** Every path that spawns an instance spawns its children: a scene's entry, `spawnFromJson` and `game.spawnPrefab(ref, options)`. The root is placed with its components, then each child in hierarchy order (what it hangs from first, whatever the file order), attached before its components start, as a scene's child is (ADR 0050). A child keeps the name the prefab gives it, so two skeletons hold two entities named `Sword`; a Save keeps them apart by their paths (ADR 0050). In a scene every entry spawns first and the prefabs' children after them, so `game.find(name)` finds a scene's entry before a prefab's child of the same name. What the engine cannot honor warns and goes on: a child whose `parent` no child is named, or that is on a cycle of parents, hangs from the root; a name two children share hangs a child from the first of them. Destroying an instance destroys its children first (ADR 0050), so a killed skeleton leaves no sword behind. `prefabInstanceRoot(entity)` gives the instance a prefab's child spawned with, and null for any other entity.

**Overrides.** An instance's `overrides` stay its root's. `childOverrides` reaches a child by its name, in the same component → prop → value shape, and reaches the first child of that name:

```json
{ "name": "Skeleton Gate", "prefab": "characters/skeleton", "childOverrides": { "Blade": { "Model": { "color": "#d4af37" } } } }
```

**The editor.** The Explorer lists a prefab's children under the prefab's row while it is open on its stage, and under each instance's row in the scene tree, nested as they hang, with the bone they hang from. The rows are read-only (dimmed): the scene file holds no entry for a child, so a click on one selects its instance, or keeps the open prefab. In the viewport a click on a child selects its instance. In 3D the outline follows only the selected instance's loaded Model. `F` still takes in its children, as does the fallback box drawn for an instance without a loaded Model. The 3D Prefab Stage (ADR 0052) shows the whole group and frames it once every Model of it has a size. An instance's override count counts its child overrides. Reset all drops them with its own overrides, and Apply all writes them into the prefab's children. The shadow preflight counts the lights a prefab's children hold.

**Validation.** `validate_project` checks a prefab's children as a scene's entities, in the space of the Project's archetype:

- `invalid-prefab-child` (an error): `children` that is not a list, or an entry that is not an object, has no name, or sets `prefab`, `overrides`, `childOverrides` or `folder`.
- `duplicate-child-name` (a warning): a name two children share.
- The nesting findings of ADR 0050: `missing-parent` and `parent-cycle` (errors), `ambiguous-parent`, `unknown-bone` and `ambiguous-bone` (checked against the Model of what the child hangs from, where a bone may be a Bone Path, ADR 0060) and `parented-rigid-body`.
- `invalid-entity-transform` on a child's transform, and every check a prefab's own components get on each child's: their params and the refs they name, the Animator's clips, the state machine, the update schedule, the Door and Shooter wiring, a SceneTransition, and a Spawner that spawns the prefab back (`spawner-loop`).

On each instance in a scene, each child is checked as a scene entity is, on the components it ends up with. A scene entry's `childOverrides` that names no child of its prefab, or a component that child does not have, is `override-key-not-in-prefab`. What a child override changes is checked as an entity's `overrides` are: each prop against the component's params, and the clips, the state machine, the Door and Shooter wiring and the SceneTransition it changes. In 3D each child's physics and Animator composition is checked there too (`rigid-body-without-collider`, `animator-without-model` and the rest), as a scene entity's is, since a child override can complete it; a finding names the child as `Skeleton Gate › Blade`. A child's component that does not belong in the scene's space is `component-space-mismatch`.

## Considered options

- **Nested `children` arrays, a tree in the prefab file.** Rejected for the reason ADR 0050 rejected it for scenes: reparenting would re-indent a subtree, and every tool would walk a tree. The flat list reuses the scene's nesting rules (`prefabChildHierarchy`) and the MCP's nesting checks.
- **A child named after its instance** (`Skeleton Gate/Sword`). Rejected: a name is what a script, `camera.follow` and a Save use, and ADR 0050 already keys a child's saved state by its path. `prefabInstanceRoot` tells which instance holds a child.
- **A child that names a prefab of its own.** Left out, not rejected: it needs cycle checks across files, overrides through two levels and a stage that shows both. A child's `prefab` stays free for it.
- **Child overrides as path keys in `overrides`** (`"Blade/Model"`). Rejected: one map would mix the root's component types with child names, and a child named like a component type would be ambiguous.
- **Each instance's children spawned right after it.** Rejected for scenes: a prefab's child would hide a scene entry of the same name from `game.find`, and the editor reaches a scene's entries by name.

## Consequences

`@waica/engine` adds `PrefabJson.children`, `SceneEntityJson.childOverrides`, the types `PrefabChildJson`, `ChildOverridesJson` and `PrefabInstanceJson`, and `prefabChildHierarchy`, `prefabChildrenOf`, `resolvePrefabChildren` and `prefabInstanceRoot`. `sceneArchetypeNeeds` and the shadow preflight take in the children's components.

The third-person skeleton prefab holds the sword: `Sword` on `handslot.r`, with `Blade` and `Guard` under it. All three skeletons of the demo and every skeleton spawned hold one, and the Gate's blade is gilded by its child override. The Gate's three sword entries are gone from the demo scene, which now draws 66 Models instead of 62. A project created earlier keeps its own files. The `third-person` e2e group checks that each skeleton's sword hangs in its hand and that the Gate's blade alone is gilded. The `editor` group opens the skeleton's stage and checks the group, the Explorer's rows, the selection outline, the framing that includes the sword, the blade's pixels and the file left unchanged.

Left out: a prefab inside a prefab; editing a prefab's children in the editor (adding, removing or reparenting one, or inspecting a child's components or an instance's child overrides); overriding a child's transform; `childOverrides` for `game.spawnPrefab`; a scene entry hanging from a prefab's child; and checking a child's bone against a Model an instance's override sets (the check reads the prefab's).
