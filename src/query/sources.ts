import {
  cursorScope,
  decodeCursor,
  encodeCursor,
  pageSize,
  textColumn
} from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { lookupCoverage } from './coverage.ts'
import { normalizeTypes, placeholders } from './names.ts'

import type { Source } from '../catalog-types.ts'
import type { Row } from '../query-primitives.ts'
import type { CoverageArgs, CoverageResult, QueryCoverage } from './types.ts'
import type { DatabaseSync } from 'node:sqlite'

export function sourceFromRow(row: Row): Source {
  const { status, rows } = row
  if (
    (status !== 'loaded' && status !== 'missing' && status !== 'skipped') ||
    typeof rows !== 'number'
  ) {
    throw new Error('Invalid source coverage row')
  }
  return {
    id: textColumn(row, 'id'),
    revision: textColumn(row, 'revision'),
    build: 12340,
    input: textColumn(row, 'input'),
    sha256: textColumn(row, 'sha256'),
    redistribution: textColumn(row, 'redistribution'),
    purpose: textColumn(row, 'purpose'),
    status,
    rows,
    ...(typeof row.reason === 'string' ? { reason: row.reason } : {}),
    types: []
  }
}

export function coverage(
  db: DatabaseSync,
  args: CoverageArgs = {}
): CoverageResult & Omit<QueryCoverage, 'coverage'> & { nextCursor?: string } {
  const types = normalizeTypes(args.types)
  const mode = args.coverage ?? 'compact'
  if (!args.includeSources && (args.limit !== undefined || args.cursor !== undefined)) {
    throw new Error('Source pagination requires includeSources')
  }
  const { coverage: result, ...navigation } = lookupCoverage(
    db,
    { types, coverage: mode },
    args.cursor === undefined ? undefined : new Set<string>()
  )
  if (!args.includeSources) {
    return { ...result, ...navigation }
  }

  const limit = pageSize(args.limit)
  const scope = cursorScope(['coverage-sources', types, mode])
  const after = args.cursor === undefined ? undefined : decodeCursor(args.cursor, scope, 1)[0]
  const typePredicate = types
    ? `EXISTS (SELECT 1 FROM source_types st WHERE st.source = s.id AND st.type IN (${placeholders(types.length)}))`
    : '1'
  const rows = statement(
    db,
    `
    SELECT s.* FROM sources s WHERE ${after === undefined ? '' : 's.id >= ? AND '}${typePredicate}
    ORDER BY s.id LIMIT ?
  `
  ).all(
    ...(after === undefined ? [] : [after]),
    ...(types ?? []),
    limit + (after === undefined ? 1 : 2)
  )
  if (after !== undefined && rows.shift()?.id !== after) {
    throw new Error('Invalid cursor for this catalog')
  }
  const sources = rows.slice(0, limit).map(sourceFromRow)
  if (sources.length) {
    const byId = new Map(sources.map((source) => [source.id, source]))
    for (const row of db
      .prepare(`
      SELECT source, type FROM source_types
      WHERE source IN (${placeholders(sources.length)}) ORDER BY source, type
    `)
      .all(...byId.keys())) {
      byId.get(textColumn(row, 'source'))?.types.push(textColumn(row, 'type'))
    }
  }
  return {
    ...result,
    ...navigation,
    sources,
    ...(rows.length > limit && { nextCursor: encodeCursor(scope, sources[limit - 1].id) })
  }
}
