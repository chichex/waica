// Puts something else in the place of a member of an object for the length of a draw (ADR 0089, ADR 0090).

/** Puts `value` in the place of `target[key]`; returns what leaves the target as it was. */
export function replaceMember<T extends object, K extends keyof T>(target: T, key: K, value: T[K]): () => void {
  const own = Object.getOwnPropertyDescriptor(target, key)
  target[key] = value
  return () => {
    if (own) Object.defineProperty(target, key, own)
    else Reflect.deleteProperty(target, key)
  }
}
