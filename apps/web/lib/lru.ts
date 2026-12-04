// In-memory LRU cache with a TTL, used by the route caches in server/caches.ts.
//
// Pure: no clock of its own. `now` is injected so tests can drive time.
// Backed by a Map, whose insertion order is the recency order (oldest first). A hit deletes and
// re-inserts the key so it becomes the most recent.
//
// Freshness (Requirement 22.7): an entry is treated as absent once it is older than `ttlMs`,
// i.e. when now() > expiresAt where expiresAt = setTime + ttlMs. Expired entries are deleted
// when accessed.

export interface LruOptions {
  /** Maximum number of entries held after every operation (Requirement 22.6). At least 1. */
  max: number;
  /** Time to live in milliseconds. */
  ttlMs: number;
  /** Current time in UTC epoch milliseconds. */
  now(): number;
}

export interface Lru<V> {
  /** The value for `key`, or undefined if absent or expired. A hit refreshes recency. */
  get(key: string): V | undefined;
  /** Inserts `key` as most recent and evicts least recent entries while size > max. */
  set(key: string, value: V): void;
  /** Number of entries currently held. */
  size(): number;
}

interface Entry<V> {
  value: V;
  expiresAt: number;
}

export function createLru<V>(opts: LruOptions): Lru<V> {
  const { ttlMs, now } = opts;
  const max = Math.max(1, Math.floor(opts.max));
  const entries = new Map<string, Entry<V>>();

  return {
    get(key) {
      const entry = entries.get(key);
      if (entry === undefined) return undefined;
      entries.delete(key);
      if (now() > entry.expiresAt) return undefined;
      entries.set(key, entry);
      return entry.value;
    },

    set(key, value) {
      entries.delete(key);
      entries.set(key, { value, expiresAt: now() + ttlMs });
      while (entries.size > max) {
        const oldest = entries.keys().next();
        if (oldest.done === true) break;
        entries.delete(oldest.value);
      }
    },

    size() {
      return entries.size;
    },
  };
}
