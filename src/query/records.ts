import { offsetSummary } from '../offset-evidence.ts'
import { parseObject, stringArg, textColumn } from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { lookupCoverage } from './coverage.ts'
import { normalizeType } from './names.ts'
import { sourceFromRow } from './sources.ts'

import type { CatalogRecord } from '../catalog-types.ts'
import type { Row } from '../query-primitives.ts'
import type {
  SearchSummary,
  CompactRecord,
  DetailArgs,
  DetailResult,
  CompactDetailResult
} from './types.ts'
import type { DatabaseSync } from 'node:sqlite'

export const offsetNote =
  "CASE WHEN r.type = 'offset' THEN json_extract(r.detail, '$.note') END AS offset_note"

export function recordSummary(row: Row): SearchSummary {
  const type = textColumn(row, 'type')
  const summary = row.summary === null ? undefined : parseObject(row, 'summary')
  return {
    type,
    id: textColumn(row, 'id'),
    name: textColumn(row, 'name'),
    ...(summary && {
      summary: type === 'offset' ? offsetSummary(summary, row.offset_note) : summary
    })
  }
}

export function compactRecord(row: Row): CompactRecord {
  return {
    ...recordSummary(row),
    source: textColumn(row, 'source'),
    locator: textColumn(row, 'locator')
  }
}

export function detail(db: DatabaseSync, args: DetailArgs & { view: 'full' }): DetailResult
export function detail(
  db: DatabaseSync,
  args: DetailArgs & { view?: 'compact' }
): CompactDetailResult
export function detail(db: DatabaseSync, args: DetailArgs): DetailResult | CompactDetailResult
export function detail(db: DatabaseSync, args: DetailArgs): DetailResult | CompactDetailResult {
  const type = normalizeType(args.type)
  const id = stringArg(args.id, 'id', 1024)
  const view = args.view ?? 'compact'
  if (view !== 'compact' && view !== 'full') {
    throw new Error('view must be full or compact')
  }
  const row = statement(
    db,
    `SELECT r.type, r.id, r.name, r.summary, r.source, r.locator, ${offsetNote}${view === 'full' ? ', r.detail' : ''}
        FROM records r WHERE r.type = ? AND r.id = ?`
  ).get(type, id)
  const record: CatalogRecord | null = row ? compactRecord(row) : null
  if (view === 'compact') {
    return { record, ...lookupCoverage(db, { types: [type], coverage: args.coverage }) }
  }
  if (row && record && row.detail !== null) {
    record.detail = parseObject(row, 'detail')
  }
  if (row && record?.type === 'offset' && record.detail && record.summary) {
    if (record.summary.uncertainty !== undefined) {
      record.detail.uncertainty = record.summary.uncertainty
    }
    if (record.summary.availability === 'absent' && record.detail.declaredValue === undefined) {
      record.detail.declaredValue = parseObject(row, 'summary').value
    }
  }
  const sourceRow = record && statement(db, 'SELECT * FROM sources WHERE id = ?').get(record.source)
  const source = sourceRow ? sourceFromRow(sourceRow) : undefined
  if (source) {
    source.types = statement(db, 'SELECT type FROM source_types WHERE source = ? ORDER BY type')
      .all(source.id)
      .map((assignment) => textColumn(assignment, 'type'))
  }
  return {
    record,
    ...(source ? { source } : {}),
    ...lookupCoverage(db, { types: [type], coverage: args.coverage ?? 'full' })
  }
}
