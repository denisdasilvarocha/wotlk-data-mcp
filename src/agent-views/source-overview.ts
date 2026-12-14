import { acquisitionMethods, itemSources } from '../services.ts'

import type { DatabaseSync } from 'node:sqlite'

type SourceArgs = Parameters<typeof itemSources>[1]
type Request = Omit<SourceArgs, 'method'> & { method?: SourceArgs['method'] | 'overview' }

export function readSources(db: DatabaseSync, { method, ...args }: Request): object {
  if (method !== 'overview') {
    return itemSources(db, { ...args, method })
  }
  if (args.cursor !== undefined || args.limit !== undefined) {
    throw new Error('Overview does not accept paging. Choose loot, vendor, craft or quest to page.')
  }
  const pages = acquisitionMethods.map((key) =>
    itemSources(db, { id: args.id, method: key, limit: 1, includeLocations: false })
  )
  const [{ item }] = pages
  return {
    item,
    methods: pages.map(({ status, sources, nextCursor, coverage }, i) => {
      const [source] = sources
      return {
        method: acquisitionMethods[i],
        status,
        coverage: coverage.status === 'loaded' ? { status: coverage.status } : coverage,
        more: Boolean(nextCursor),
        example: source && {
          kind: source.kind,
          owner: source.owner,
          ownerEvidence: source.ownerEvidence,
          ...(source.method === 'loot'
            ? {
                path: source.path.map((entry) => ({ source: entry.source, locator: entry.locator }))
              }
            : { relation: source.relation, event: source.event })
        }
      }
    })
  }
}
