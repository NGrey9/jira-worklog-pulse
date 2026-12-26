import { kvs, WhereConditions } from '@forge/kvs';
import type { StorageAdapter, StoredRecord } from './store.js';

/**
 * Production Atlassian Forge Key-Value Store (`@forge/kvs`) adapter.
 * 100% Atlassian-hosted with Data Residency support ("Runs on Atlassian" compliant).
 */
export class ForgeKvsStorageAdapter implements StorageAdapter {
  private readonly pageSize: number;

  constructor(pageSize = 20) {
    this.pageSize = Math.min(Math.max(pageSize, 1), 20);
  }

  async get<T>(key: string): Promise<T | undefined> {
    return kvs.get<T>(key);
  }

  async set<T>(key: string, value: T): Promise<void> {
    await kvs.set(key, value);
  }

  async delete(key: string): Promise<void> {
    await kvs.delete(key);
  }

  async queryByPrefix<T>(prefix: string): Promise<StoredRecord<T>[]> {
    const records: StoredRecord<T>[] = [];
    let cursor: string | undefined;

    do {
      let query = kvs
        .query()
        .where('key', WhereConditions.beginsWith(prefix))
        .limit(this.pageSize);

      if (cursor) {
        query = query.cursor(cursor);
      }

      const page = await query.getMany<T>();
      for (const item of page.results) {
        records.push({
          key: item.key,
          value: item.value
        });
      }
      cursor = page.nextCursor;
    } while (cursor);

    return records;
  }
}
