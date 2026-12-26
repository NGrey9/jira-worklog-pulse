import type { StorageAdapter, StoredRecord } from './store.js';

/**
 * Deterministic In-Memory StorageAdapter using structuredClone isolation
 * (simulating Forge KVS serialization boundaries cleanly for local integration tests).
 */
export class InMemoryStorageAdapter implements StorageAdapter {
  private readonly map = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | undefined> {
    const value = this.map.get(key);
    return value === undefined ? undefined : structuredClone(value as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.map.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }

  async queryByPrefix<T>(prefix: string): Promise<StoredRecord<T>[]> {
    const results: StoredRecord<T>[] = [];
    for (const [key, value] of this.map.entries()) {
      if (key.startsWith(prefix)) {
        results.push({
          key,
          value: structuredClone(value as T)
        });
      }
    }
    results.sort((a, b) => a.key.localeCompare(b.key));
    return results;
  }

  clear(): void {
    this.map.clear();
  }

  size(): number {
    return this.map.size;
  }
}
