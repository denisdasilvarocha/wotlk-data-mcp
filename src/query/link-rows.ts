import { derivedVendorSales, saleCursorPosition, validateSaleCursor } from '../acquisition.ts'
import { stringArg } from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { normalizeType } from './names.ts'
import { offsetNote } from './records.ts'

import type { Row } from '../query-primitives.ts'
import type { Direction, RecordKey, RelationshipArgs } from './types.ts'
import type { DatabaseSync } from 'node:sqlite'

const outgoing = 'l.from_type = $type AND l.from_id = $id'
const incoming = 'l.to_type = $type AND l.to_id = $id'

export interface RelationshipFilters extends RecordKey {
  direction: Direction | 'both'
  relation: string | undefined
  isOutgoing: string
}

export function relationshipFilters(args: RelationshipArgs): RelationshipFilters {
  const type = normalizeType(args.type)
  const id = stringArg(args.id, 'id', 1024)
  const direction = args.direction ?? 'both'
  if (direction !== 'both' && direction !== 'outgoing' && direction !== 'incoming') {
    throw new Error('direction must be outgoing, incoming, or both')
  }
  const relation = args.relation === undefined ? undefined : stringArg(args.relation, 'relation')
  const isOutgoing =
    direction === 'outgoing' ? '1' : direction === 'incoming' ? '0' : `(${outgoing})`
  return { type, id, direction, relation, isOutgoing }
}

function endpoints(direction: RelationshipFilters['direction']): string[] {
  if (direction === 'both') {
    return [outgoing, `${incoming} AND NOT (${outgoing})`]
  }
  return [direction === 'incoming' ? incoming : outgoing]
}

export function relationshipRows(
  db: DatabaseSync,
  filters: RelationshipFilters,
  { allRelations = false, paginated = false } = {},
  existingVendor?: ReturnType<typeof derivedVendorSales>
): {
  sql: string
  bindings: Record<string, string>
  vendor?: ReturnType<typeof derivedVendorSales>
} {
  const { type, id, direction } = filters
  const relation = allRelations ? undefined : filters.relation
  const bindings: Record<string, string> = { $type: type, $id: id }
  if (relation !== undefined) {
    bindings.$relation = relation
  }
  const byRelation = relation === undefined ? '' : ' AND l.relation = $relation'
  const afterCursor = paginated
    ? " AND (l.link_id, '') >= ($linkId, $saleKey) ORDER BY l.link_id LIMIT $limit"
    : ''
  const raw = endpoints(direction)
    .map((endpoint) => {
      const rows = `SELECT l.*, '' AS sale_key FROM links l WHERE ${endpoint}${byRelation}${afterCursor}`
      return paginated ? `SELECT * FROM (${rows})` : rows
    })
    .join(' UNION ALL ')
  if (relation !== undefined && relation !== 'sells') {
    return { sql: raw, bindings }
  }
  if (
    (type === 'item' && direction !== 'outgoing') ||
    ((type === 'npc' || type === 'npc-spawn') && direction !== 'incoming')
  ) {
    const vendor = existingVendor ?? derivedVendorSales(db, type, filters.id)
    return {
      sql: vendor.sql ? `${raw} UNION ALL SELECT * FROM (${vendor.sql})` : raw,
      bindings: { ...bindings, ...vendor.bindings },
      vendor
    }
  }
  return { sql: raw, bindings }
}

export function relationshipPage(
  db: DatabaseSync,
  filters: RelationshipFilters,
  position: string | undefined,
  limit: number
): { rows: Row[]; vendor?: ReturnType<typeof derivedVendorSales> } {
  const { isOutgoing } = filters
  const anchor =
    position === undefined ? { $linkId: 1, $saleKey: '' } : saleCursorPosition(position)
  const { sql: matchedRows, bindings, vendor } = relationshipRows(db, filters, { paginated: true })
  const rows = statement(
    db,
    `
    SELECT l.*, ${isOutgoing} AS outgoing, r.type, r.id, r.name, r.summary, ${offsetNote},
      coalesce(CASE WHEN l.relation = 'sells' THEN json_extract(l.detail, '$.locator') END,
        origin.locator) AS locator
    FROM (
      SELECT * FROM (${matchedRows})
      WHERE (link_id, sale_key) >= ($linkId, $saleKey)
      ORDER BY link_id, sale_key LIMIT $limit
    ) l
    LEFT JOIN records r ON (
      r.type = CASE WHEN ${isOutgoing} THEN l.to_type ELSE l.from_type END AND
      r.id = CASE WHEN ${isOutgoing} THEN l.to_id ELSE l.from_id END
    )
    LEFT JOIN records origin ON (
      l.relation IN ('creates-item', 'transforms-into-item')
      OR (l.relation = 'reagent' AND l.source = 'dbc:Spell.dbc')
    )
      AND l.from_type = 'spell' AND (origin.type, origin.id) = (l.from_type, l.from_id)
      AND origin.source = l.source
    ORDER BY l.link_id, l.sale_key
  `
  ).all({ ...bindings, ...anchor, $limit: limit + (position === undefined ? 1 : 2) })
  validateSaleCursor(rows, position)
  return { rows, vendor }
}
