import { parseObject, textColumn } from '../query-primitives.ts'
import { statement } from '../statements.ts'

import type { Row } from '../query-primitives.ts'
import type { DatabaseSync, StatementSync } from 'node:sqlite'

export interface PageArgs {
  id: string
  limit?: number
  cursor?: string
}

export interface Evidence {
  source: string
  locator: string | null
}

export interface Entity {
  type: string
  id: string
  name: string | null
  evidence: Evidence | null
}

export type EvidenceStatus = 'known' | 'unknown' | 'missing-entity'

export function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

export function number(value: unknown): number | null {
  return typeof value === 'number' ? value : null
}

export function entity(db: DatabaseSync, type: string, id: string): Entity {
  const row = statement(
    db,
    'SELECT name, source, locator FROM records WHERE type = ? AND id = ?'
  ).get(type, id)
  return {
    type,
    id,
    name: row ? textColumn(row, 'name') : null,
    evidence: row
      ? { source: textColumn(row, 'source'), locator: textColumn(row, 'locator') }
      : null
  }
}

export function evidenceStatus(subject: Entity, hasEvidence: boolean): EvidenceStatus {
  return subject.evidence === null ? 'missing-entity' : hasEvidence ? 'known' : 'unknown'
}

export function linkEvidence(
  row: Row,
  fallback?: Evidence | null,
  detail = row.detail === null ? undefined : parseObject(row, 'detail')
): Evidence {
  const source = textColumn(row, 'source')
  const locator = text(detail?.locator)
  return { source, locator: locator ?? (fallback?.source === source ? fallback.locator : null) }
}

export function requiredRow(query: StatementSync, id: string | number): Row {
  const row = query.get(id)
  if (!row) {
    throw new Error('Missing catalog record referenced by a query result')
  }
  return row
}
