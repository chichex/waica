# What the player carries is stats, and a door remembers itself in one

Issue #201 adds keys and locked doors, so Waica needs a place for what the player carries. A key picked up in one room must still be there in the next, and a door opened once must stay open when its scene loads again.

**Decision.** What the player carries is Game stats (`game.stats`), not a component. A pickup is a `Collectible` that adds to a stat: a coin adds to `points`, a key to `keys`. Whatever needs an item reads or spends that stat: a `Door` with `key: 'keys'` opens while `stats.count('keys') >= cost` and spends `cost` when `consume` is on. A HUD shows the inventory by binding the stat in a UI Piece (`🔑 {{keys}}`). A door remembers that it is open in a boolean stat of its own, `openStat`. A door that finds it `true` when it spawns is gone on its first step, silently. A door that sees it turn `true` later opens, sound and event included. So code opens a door by setting a stat, and nothing else needs a handle on the door.

**Why stats.** Stats are session-scoped: they survive a scene change, and the entities of a scene do not. The player entity is rebuilt from the scene file each time its scene loads, so an inventory on it would be lost on every swap. Stats already have everything an inventory needs: a declaration with an initial value (`src/stats.json`), change notifications, `{{stat}}` bindings in UI Pieces, a `ref: 'stat'` param kind that the inspector offers as a picker, and `validate_project`'s `undeclared-stat` warning. Save and load (#300) has one store to write instead of two.

**Rejected.**
- An `Inventory` component on the player. It dies with its scene, and it would need its own HUD binding and its own validation.
- A session-scoped inventory service in the engine beside the stats. It would be a second store with the same lifetime, and every reader and the save would need to know both.
- Remembering a door through the scene file or a list of destroyed entity names. The scene file is authored data, and a Game never writes it. A list keyed by name breaks when the entity is renamed, and it is a second store again.

**Consequences.** An item is a number with a name. It has no icon, description or category of its own; a game that needs them keeps them in its UI Pieces or its own code. Two players share one inventory, because stats belong to the Game. A `Collectible` still has no memory: a key comes back when its scene loads again. A game that must not hand it out twice sets a stat when it is taken, the way a door does. Reading a stat each step costs one map lookup per door.
