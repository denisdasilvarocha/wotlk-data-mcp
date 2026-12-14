import { saleCursorValue, sourceDomains } from './acquisition.ts'
import { lootRows } from './acquisition/loot.ts'
import {
  cursorScope,
  decodeCursor,
  encodeCursor,
  pageSize,
  stringArg,
  textColumn
} from './query-primitives.ts'
import { coverage } from './query.ts'
import { directRows, directSources } from './services/direct-sources.ts'
import { entity, evidenceStatus } from './services/evidence.ts'
import { lootSources } from './services/loot.ts'

import type { Row } from './query-primitives.ts'
import type { CoverageResult } from './query.ts'
import type { DirectSource } from './services/direct-sources.ts'
import type { Entity, EvidenceStatus, PageArgs } from './services/evidence.ts'
import type { LootSource } from './services/loot.ts'
import type { DatabaseSync } from 'node:sqlite'

export { trainerSpells } from './services/trainer.ts'
export type { TrainerSpellsResult } from './services/trainer.ts'

export const acquisitionMethods = ['loot', 'vendor', 'craft', 'quest'] as const
type Method = (typeof acquisitionMethods)[number]
type ItemSourcesArgs = PageArgs & { method?: Method | 'all'; includeLocations?: boolean }

export interface ItemSourcesResult<Source = LootSource | DirectSource> {
  item: Entity
  status: EvidenceStatus
  sources: Source[]
  nextCursor?: string
  coverage: CoverageResult
}

function sourceCursor(row: Row, method: Method, scope: string, allScope?: string): string {
  const inner =
    method === 'loot'
      ? encodeCursor(
          scope,
          textColumn(row, 'path_key'),
          String(row.owner_id),
          String(row.difficulty_id)
        )
      : encodeCursor(scope, saleCursorValue(row.link_id, row.sale_key))
  return allScope === undefined ? inner : encodeCursor(allScope, method, inner)
}

export function itemSources(
  db: DatabaseSync,
  args: PageArgs & { method?: 'loot' }
): ItemSourcesResult<LootSource>
export function itemSources(db: DatabaseSync, args: ItemSourcesArgs): ItemSourcesResult
export function itemSources(db: DatabaseSync, args: ItemSourcesArgs): ItemSourcesResult {
  const id = stringArg(args.id, 'id', 1024)
  const limit = pageSize(args.limit)
  const selected = args.method ?? 'loot'
  if (selected !== 'all' && !acquisitionMethods.includes(selected)) {
    throw new Error('Invalid acquisition method')
  }
  const requested = selected === 'all' ? acquisitionMethods : [selected]
  const allScope = selected === 'all' ? cursorScope(['item-sources', id, 'all']) : undefined
  let start = 0
  let { cursor } = args
  if (allScope !== undefined && cursor !== undefined) {
    const [method, innerCursor] = decodeCursor(cursor, allScope, 2)
    start = requested.findIndex((candidate) => candidate === method)
    if (start < 0) {
      throw new Error('Invalid cursor position')
    }
    cursor = innerCursor
  }

  const sources: ItemSourcesResult['sources'] = []
  let nextCursor: string | undefined
  let fullPage: string | undefined
  for (const method of requested.slice(start)) {
    const scope = cursorScope(
      method === 'loot' ? ['item-sources', id] : ['item-sources', id, method]
    )
    const remaining = limit - sources.length
    const { rows, vendor } =
      method === 'loot'
        ? { rows: lootRows(db, id, scope, cursor, remaining + 1), vendor: undefined }
        : directRows(db, id, method, scope, cursor, remaining + 1)
    cursor = undefined
    if (!rows.length) {
      continue
    }
    const page = rows.slice(0, remaining)
    if (page.length) {
      sources.push(
        ...(method === 'loot'
          ? lootSources(db, page)
          : directSources(db, id, method, page, args.includeLocations !== false, vendor))
      )
      if (page.length === remaining) {
        fullPage = sourceCursor(page[remaining - 1], method, scope, allScope)
      }
    }
    if (rows.length > remaining) {
      nextCursor = fullPage
      break
    }
  }

  const item = entity(db, 'item', id)
  return {
    item,
    status: evidenceStatus(item, sources.length > 0),
    sources,
    ...(nextCursor === undefined ? {} : { nextCursor }),
    coverage: coverage(db, {
      types: ['item', ...requested.flatMap((method) => sourceDomains[method])]
    })
  }
}
