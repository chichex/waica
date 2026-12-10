# A projectile flies by queries, not by a physics body

Issue #201 adds ranged attacks: a `Shooter` that fires a prefab and a `Projectile` that flies, hurts what it hits and stops at walls, in 2D and 3D scenes. Something has to move the shot and find what it hits.

**Decision.** A `Projectile` moves its own entity: `speed` units per second along a unit direction, until it has flown `range`. Before each step it casts `game.query.ray` along the step, from where it is to where it will be. The first wall on the ray stops it there: a `Solid` in 2D, a solid `Collider` in 3D. Its first step starts from the shooter's centre instead, so a shot fired point-blank into a wall dies at the wall. What it hurts follows each space's existing convention:

- In 2D, its own `Hitbox` mask, through `onCollide`, like `Hazard` and `Collectible`.
- In 3D, the solid body the ray reaches, when the shooter's `Collider` mask names that body's layer, like `MeleeAttack`'s 3D blow.

It never hits its shooter.

**Why.** One rule covers both spaces, and the shot cannot pass a wall at any speed, because the ray covers the whole step. It needs nothing from the physics engine that the queries do not already offer:

- In 2D, `DynamicBody` would give it gravity and Solid contacts, but it has no 3D counterpart, so the two spaces would get two different shots. And a body spawned inside a wall is pushed out of it by overlap recovery instead of dying there: the example's project-owned bullet destroyed itself on that recovery contact.
- In 3D, an entity holds one `Collider` (#296), and a fixed `Collider` does not follow its entity. A moving shot would need a `RigidBody` of its own: a dynamic sensor body that ignores walls, or a kinematic one that the character controller drives under gravity.

**Rejected.**
- A dynamic `RigidBody` with a sensor `Collider` in 3D, `DynamicBody` in 2D: two mechanisms with different failure modes, and the 3D one still needs its own wall test.
- Hurting through an area query in 2D. It would duplicate what the projectile's Hitbox mask already says.

**Consequences.** A shot flies straight: no gravity, no homing, no bounce. A game that wants an arcing grenade gives it a `DynamicBody` and its own component. A 2D shot finds walls by ray but targets by Hitbox overlap between steps, so a shot faster than the narrowest target's width per step (60 steps a second) can skip it. A 3D shot hurts only solid bodies, since sensors never stop a ray. A 3D shot without a shooter, placed by hand, hurts any body with a `Health`.
