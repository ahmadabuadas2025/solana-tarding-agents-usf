/**
 * A stable handle to a provider that can be replaced at runtime.
 *
 * Every service is handed its providers once, at construction. When API keys
 * change from the console, the registry is rebuilt and each handle is pointed
 * at the new instance, so every holder sees the new provider on its next call
 * without being rebuilt itself.
 */
export function swappable<T extends object>(initial: T): { proxy: T; set(next: T): void } {
  let current = initial;
  const proxy = new Proxy({} as T, {
    get(_target, property) {
      const value = Reflect.get(current, property, current);
      // Bind to the real instance so private fields and `this` keep working.
      return typeof value === 'function' ? value.bind(current) : value;
    },
    has(_target, property) {
      return property in current;
    },
  });
  return { proxy, set: (next) => { current = next; } };
}
