/** Where a watched object keeps its watched properties' values and whom it tells of a change. */
const WATCH = Symbol('waica.propertyWatch')

interface Watch {
  readonly values: Record<string, unknown>
  changed: () => void
}

interface Watched {
  [WATCH]: Watch
}

/** One accessor per property name, shared by every watched object: the value is the object's own. */
const accessors = new Map<string, PropertyDescriptor>()

function accessorOf(key: string): PropertyDescriptor {
  const known = accessors.get(key)
  if (known) return known
  const accessor: PropertyDescriptor = {
    configurable: true,
    enumerable: true,
    get(this: Watched): unknown {
      return this[WATCH].values[key]
    },
    set(this: Watched, value: unknown): void {
      const watch = this[WATCH]
      const before = watch.values[key]
      watch.values[key] = value
      if (value !== before) watch.changed()
    },
  }
  accessors.set(key, accessor)
  return accessor
}

/**
 * Calls `changed` on every later write that changes one of `keys`, the
 * object's own plain properties. They read and enumerate as before, and
 * whoever holds the object keeps it: it is the same one. It works on the
 * instance, not on its class, because a subclass field (`width = 3`) is
 * defined on the instance and would hide an accessor of the class. Watching
 * an object again only replaces `changed`. Returns false, leaving the object
 * as it was, when one of the properties is not a plain one of its own: a
 * getter, a frozen one, none at all.
 */
export function watchProperties(target: object, keys: readonly string[], changed: () => void): boolean {
  const watched = (target as Partial<Watched>)[WATCH]
  if (watched) {
    watched.changed = changed
    return true
  }
  if (!Object.isExtensible(target)) return false
  const values: Record<string, unknown> = {}
  for (const key of keys) {
    const own = Object.getOwnPropertyDescriptor(target, key)
    if (!own || !('value' in own) || !own.writable || !own.configurable) return false
    values[key] = own.value
  }
  const watch: Watch = { values, changed }
  Object.defineProperty(target, WATCH, { value: watch })
  for (const key of keys) Object.defineProperty(target, key, accessorOf(key))
  return true
}
