# A solid body passes through the layers it names

In a 3D scene every solid `Collider` stopped every kinematic body: `collidesWith` only says who is told about a contact, and a sensor stops nobody, walls included. A dog that followed its owner through a group of people got stuck behind their legs (issue #569).

**The field.** `Collider.passesThrough` lists Collision Layers, with the values of `collidesWith`, `'*'` included. It is empty by default. It is a field of its own because changing what `collidesWith` means would change every game.

**The rule.** Two solid bodies of different entities go through each other when the `passesThrough` of either names the `layer` of the other. Both are read live. A sensor is out of it, and so is a pair of bodies of one entity, so the capsules of a ragdoll keep colliding with each other.

**Where it holds.** Everything that stops or pushes a body:

- The queries of the character controller, its ground, its step up and the way out of a wall ([ADR 0069](./0069-an-idle-kinematic-body-gets-out-of-a-wall.md)) leave those bodies out, and so do the decks of the platforms it reads.
- A moving platform neither carries nor pushes what goes through it, and what goes through an obstacle is not stopped by it while it is carried or pushed.
- Rapier computes no contact for the pair: a physics hook (`filterContactPair`) discards it. Only the colliders of a body that declares the field ask for the hook, and the world steps with hooks and an event queue only while some body declares it, the steps of zero seconds that refresh the queries included. A change of the field or of a layer wakes the dynamic bodies, since a sleeping one keeps the contacts it had.
- The controls of navigation that stop a mover at a body leave it out too: the room for a maneuver, the footing under a walk and the neighbors that a mover with `avoidMovers` leans aside or waits for.

**What is told.** With no contact there is no `onBodyContact`. The pair is found by an overlap query after the step and told by `onCollide`, with the interest rules a sensor's pair has: a solid with the default mask hears nothing.

**What changes from ADR 0069.** There `layer` and `collidesWith` do not count to get out of a wall, because a walk ignores them. A walk now has one way to ignore a solid, and the way out follows it.

**While no body declares it**, no query takes a predicate, no step takes a hook and nothing else is done but look: a scene moves exactly as before.

Accepted:

- `default` is the layer of everything that names no other, walls and floors included, so naming it goes through them.
- The route of a `Chaser` or a `Patrol` and the casts of `game.query` stay as they are: a mover that goes through fixed bodies may still walk around them, or find no way. So do the checks for headroom and for a clear span, which count every fixed solid.
- A game that changes the field or a layer on every step lets no dynamic body sleep.

Rejected: Rapier's collision groups, which limit the number of layers and cannot say that one side is enough; a sensor, which stops nobody; and computing the contact without its impulse, which would keep `onBodyContact` for bodies that never touch.
