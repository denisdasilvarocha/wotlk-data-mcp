import { directFilters, sourceDomains } from '../acquisition.ts'
import {
  decodeCursor,
  encodeCursor,
  normalizeApostrophes,
  pageSize,
  stringArg,
  textColumn
} from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { lookupCoverage } from './coverage.ts'
import { configureFilters, searchScope } from './filters.ts'
import { searchOrder, searchTiers, substringCandidate } from './matches.ts'
import { normalizeTypes, placeholders } from './names.ts'
import { compactRecord, offsetNote, recordSummary } from './records.ts'
import { suggestRecords } from './suggestions.ts'

import type { Row } from '../query-primitives.ts'
import type { SearchPredicate } from './matches.ts'
import type { RecordKey, SearchArgs, SearchResult } from './types.ts'
import type { DatabaseSync } from 'node:sqlite'

const recordAliases = new Map<string, RecordKey>([['icc', { type: 'map', id: '631' }]])

function attachCraftingSpells(db: DatabaseSync, records: SearchResult['records']): void {
  if (!records.length) {
    return
  }
  const items = new Map(records.map((item) => [item.id, item]))
  const rows = db
    .prepare(`
    SELECT DISTINCT l.to_id, l.from_id, s.name, s.source, s.locator
    FROM links l LEFT JOIN records s ON s.type = 'spell' AND s.id = l.from_id
    WHERE l.to_type = 'item' AND l.to_id IN (${placeholders(items.size)}) AND ${directFilters.craft}
    ORDER BY l.to_id, l.from_id
  `)
    .all(...items.keys())
  for (const row of rows) {
    const item = items.get(textColumn(row, 'to_id'))
    if (!item) {
      throw new Error('Invalid crafting spell result')
    }
    const spells = (item.craftingSpells ??= [])
    spells.push({
      id: textColumn(row, 'from_id'),
      ...(row.name !== null && {
        name: textColumn(row, 'name'),
        source: textColumn(row, 'source'),
        locator: textColumn(row, 'locator')
      })
    })
  }
}

function searchPage(
  db: DatabaseSync,
  tiers: SearchPredicate[],
  { conditions, values, types }: SearchPredicate & { types?: string[] },
  query: string,
  limit: number,
  includeEvidence: boolean,
  cursor?: string[]
): Row[] {
  let anchor: Row | undefined
  const page: Row[] = []
  for (const tier of tiers) {
    const tierConditions = [...tier.conditions, ...conditions]
    const tierValues = [...tier.values, ...values]
    if (cursor && !anchor) {
      const anchorWhere = [...tierConditions, 'type = ?', 'id = ?'].join(' AND ')
      anchor = statement(db, `SELECT name_key FROM records r WHERE ${anchorWhere}`).get(
        ...tierValues,
        ...cursor
      )
      if (!anchor) {
        continue
      }
      tierConditions.push(`(${searchOrder}) > (?, ?, ?)`)
      tierValues.push(anchor.name_key, ...cursor)
    }
    const candidate = tier.substring ? substringCandidate(db, query) : undefined
    const columns = `r.type, r.id, r.name, r.summary, ${offsetNote}${includeEvidence ? ', r.source, r.locator' : ''}`
    if (candidate && types?.length === 1) {
      tierConditions.unshift('c.record_type = ?')
      tierValues.unshift(types[0])
    }
    const where = tierConditions.length ? `WHERE ${tierConditions.join(' AND ')}` : ''
    let sql: string
    if (candidate) {
      sql = `SELECT * FROM (
          SELECT ${columns}, r.name_key FROM record_name_search(?) AS c
          CROSS JOIN records r ON (r.type, r.id) = (c.record_type, c.record_id)
          ${where} ORDER BY c.rowid LIMIT ?
        ) ORDER BY ${searchOrder}`
      tierValues.unshift(candidate)
    } else if (query.includes("'")) {
      sql = `WITH page AS MATERIALIZED (
          SELECT ${searchOrder} FROM records r ${where} ORDER BY ${searchOrder} LIMIT ?
        )
        SELECT ${columns} FROM page p JOIN records r ON (r.type, r.id) = (p.type, p.id)
        ORDER BY p.name_key, p.type, p.id`
    } else {
      sql = `SELECT ${columns} FROM records r ${where} ORDER BY ${searchOrder} LIMIT ?`
    }
    const rows = statement(db, sql).all(...tierValues, limit + 1 - page.length)
    page.push(...rows)
    if (page.length > limit) {
      break
    }
  }
  if (cursor && !anchor) {
    throw new Error('Invalid cursor for this catalog')
  }
  return page
}

export function search(db: DatabaseSync, args: SearchArgs = {}): SearchResult {
  const query =
    args.query === undefined || args.query === ''
      ? ''
      : normalizeApostrophes(stringArg(args.query, 'query').trim().toLowerCase())
  const limit = pageSize(args.limit)
  const match = args.match ?? 'contains'
  if (match !== 'contains' && match !== 'exact' && match !== 'prefix') {
    throw new Error('match must be contains, exact, or prefix')
  }
  const filters = configureFilters(args.filters ?? {}, normalizeTypes(args.types))
  const { types } = filters
  const conditions = [...filters.conditions]
  const values = [...filters.values]
  if (types) {
    conditions.push(types.length === 1 ? 'type = ?' : `type IN (${placeholders(types.length)})`)
    values.push(...types)
  }
  const alias = recordAliases.get(query)
  const tiers = searchTiers(
    db,
    query,
    match,
    alias && types?.includes(alias.type) ? alias : undefined
  )
  const method = args.filters?.acquisitionMethod
  const includeEvidence = args.filters?.spellRank !== undefined || method === 'craft'
  const cursor =
    args.cursor === undefined
      ? undefined
      : decodeCursor(args.cursor, searchScope(query, match, filters), 2)
  const page = searchPage(
    db,
    tiers,
    { conditions, values, types },
    query,
    limit,
    includeEvidence,
    cursor
  )
  const records = page.slice(0, limit).map(includeEvidence ? compactRecord : recordSummary)
  if (method === 'craft') {
    attachCraftingSpells(db, records)
  }
  const last = records.at(-1)
  const context = lookupCoverage(
    db,
    { types: method ? ['item', ...sourceDomains[method]] : types, coverage: args.coverage },
    types ? undefined : new Set(records.map(({ type }) => type))
  )
  const suggestions =
    !cursor && !last ? suggestRecords(db, query, types, { conditions, values }) : []
  return {
    records,
    ...(last && page.length > limit
      ? { nextCursor: encodeCursor(searchScope(query, match, filters), last.type, last.id) }
      : {}),
    ...context,
    ...(suggestions.length > 0 && { suggestions: { ...context.suggestions, records: suggestions } })
  }
}
