import { acquisitionDetail, saleCursorValue } from '../acquisition.ts'
import {
  cursorScope,
  decodeCursor,
  encodeCursor,
  pageSize,
  textColumn
} from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { lookupCoverage } from './coverage.ts'
import { relationshipFilters, relationshipRows, relationshipPage } from './link-rows.ts'
import { recordSummary } from './records.ts'
import { similarTerms } from './suggestions.ts'

import type { derivedVendorSales } from '../acquisition.ts'
import type { RelationshipFilters } from './link-rows.ts'
import type {
  CoverageMode,
  Relationship,
  RelationshipArgs,
  RelationshipContext,
  RelationshipResult,
  RelationshipSummary
} from './types.ts'
import type { DatabaseSync } from 'node:sqlite'

function relationshipContext(
  db: DatabaseSync,
  filters: RelationshipFilters,
  relatedTypes: string[],
  coverageMode: CoverageMode,
  firstPage: boolean,
  vendor?: ReturnType<typeof derivedVendorSales>
): RelationshipContext {
  const { type, id, relation } = filters
  const context = lookupCoverage(db, {
    types: [...new Set([type, ...relatedTypes])],
    coverage: coverageMode
  })
  let suggestions: string[] = []
  if (relation !== undefined && relatedTypes.length === 0 && firstPage) {
    const { sql, bindings } = relationshipRows(db, filters, { allRelations: true }, vendor)
    suggestions = similarTerms(
      relation
        .trim()
        .toLowerCase()
        .replaceAll(/[\s_]+/g, '-'),
      db
        .prepare(`SELECT DISTINCT l.relation FROM (${sql}) l`)
        .all(bindings)
        .map((row) => textColumn(row, 'relation'))
    )
  }
  return {
    recordAvailable:
      statement(db, 'SELECT 1 FROM records WHERE type = ? AND id = ?').get(type, id) !== undefined,
    relationshipStatus: relatedTypes.length ? 'known' : 'unknown',
    ...context,
    ...(suggestions.length > 0 && {
      suggestions: { ...context.suggestions, relation: suggestions }
    })
  }
}

function relationshipSummary(
  db: DatabaseSync,
  filters: RelationshipFilters,
  coverage: CoverageMode = 'compact'
): RelationshipSummary {
  const { isOutgoing } = filters
  const { sql: matchedRows, bindings, vendor } = relationshipRows(db, filters)
  const groups: RelationshipSummary['groups'] = db
    .prepare(`
      SELECT ${isOutgoing} AS outgoing, l.relation,
        CASE WHEN ${isOutgoing} THEN l.to_type ELSE l.from_type END AS related_type,
        count(*) AS count
      FROM (${matchedRows}) l
      GROUP BY outgoing, l.relation, related_type ORDER BY outgoing, l.relation, related_type
    `)
    .all(bindings)
    .map((row) => ({
      direction: row.outgoing === 1 ? 'outgoing' : 'incoming',
      relation: textColumn(row, 'relation'),
      relatedType: textColumn(row, 'related_type'),
      count: Number(row.count)
    }))
  return {
    groups,
    ...relationshipContext(
      db,
      filters,
      groups.map(({ relatedType }) => relatedType),
      coverage,
      true,
      vendor
    )
  }
}

export function relationships(
  db: DatabaseSync,
  args: RelationshipArgs & { view: 'summary' }
): RelationshipSummary
export function relationships(
  db: DatabaseSync,
  args: RelationshipArgs & { view?: 'detail' }
): RelationshipResult
export function relationships(
  db: DatabaseSync,
  args: RelationshipArgs
): RelationshipSummary | RelationshipResult
export function relationships(
  db: DatabaseSync,
  args: RelationshipArgs
): RelationshipSummary | RelationshipResult {
  const filters = relationshipFilters(args)
  const { type, id, direction, relation } = filters
  const view = args.view ?? 'detail'
  if (view === 'summary') {
    if (args.limit !== undefined || args.cursor !== undefined) {
      throw new Error('Summary view does not accept limit or cursor')
    }
    return relationshipSummary(db, filters, args.coverage)
  }
  if (view !== 'detail') {
    throw new Error('view must be summary or detail')
  }
  const limit = pageSize(args.limit)
  const scope = cursorScope(['relationships', type, id, direction, relation])
  const position = args.cursor === undefined ? undefined : decodeCursor(args.cursor, scope, 1)[0]
  const { rows, vendor } = relationshipPage(db, filters, position, limit)
  const page = rows.slice(0, limit)
  const context = relationshipContext(
    db,
    filters,
    page.map((row) => textColumn(row, row.outgoing === 1 ? 'to_type' : 'from_type')),
    args.coverage ?? 'full',
    position === undefined,
    vendor
  )
  const links: Relationship[] = []
  for (const row of page) {
    const fromQuery = row.outgoing === 1
    const record = row.type === null ? null : recordSummary(row)
    const linkDetail = acquisitionDetail(row, vendor)
    links.push({
      fromType: textColumn(row, 'from_type'),
      fromId: textColumn(row, 'from_id'),
      relation: textColumn(row, 'relation'),
      toType: textColumn(row, 'to_type'),
      toId: textColumn(row, 'to_id'),
      source: textColumn(row, 'source'),
      ...(typeof row.locator === 'string' && { locator: row.locator }),
      ...(linkDetail && { detail: linkDetail }),
      direction: fromQuery ? 'outgoing' : 'incoming',
      record,
      fromAvailable: fromQuery ? context.recordAvailable : record !== null,
      targetAvailable: fromQuery ? record !== null : context.recordAvailable
    })
  }
  const last = rows[limit - 1]
  return {
    links,
    ...(rows.length > limit && {
      nextCursor: encodeCursor(scope, saleCursorValue(last.link_id, last.sale_key))
    }),
    ...context
  }
}
