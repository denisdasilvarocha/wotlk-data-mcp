import { LRUCache } from 'lru-cache'

import type { DatabaseSync, StatementSync } from 'node:sqlite'

const stores = new WeakMap<DatabaseSync, LRUCache<string, StatementSync>>()

export function statement(db: DatabaseSync, sql: string): StatementSync {
  let store = stores.get(db)
  if (!store) {
    store = new LRUCache<string, StatementSync>({
      max: 32,
      memoMethod: (query): StatementSync => db.prepare(query)
    })
    stores.set(db, store)
  }
  return store.memo(sql)
}
