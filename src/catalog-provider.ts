import { verifyCatalog } from './storage.ts'
import { DatabaseSync } from 'node:sqlite'

const snapshots = new WeakSet<DatabaseSync>()

export function isSnapshot(db: DatabaseSync): boolean {
  return snapshots.has(db)
}

function openCatalog(path: string): DatabaseSync {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    verifyCatalog(db)
  } catch (cause) {
    db.close()
    throw new Error(
      `Cannot serve ${path}. Select a build 12340 catalog or recreate it with wotlk-data-mcp import.`,
      { cause }
    )
  }
  snapshots.add(db)
  process.once('exit', () => db.close())
  return db
}

export function catalogProvider(
  path: string | (() => Promise<string>)
): () => Promise<DatabaseSync> {
  const catalog = typeof path === 'string' ? openCatalog(path) : path
  let pending: Promise<DatabaseSync> | undefined

  return function getDb(): Promise<DatabaseSync> {
    return (pending ??=
      typeof catalog === 'function'
        ? catalog()
            .then(openCatalog)
            .catch((error: unknown) => {
              pending = undefined
              throw error
            })
        : Promise.resolve(catalog))
  }
}
