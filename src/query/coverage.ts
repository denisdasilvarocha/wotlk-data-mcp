import { isSnapshot } from '../catalog-provider.ts'
import { textColumn } from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { compareNames, placeholders } from './names.ts'
import { similarTerms } from './suggestions.ts'

import type {
  CoverageArgs,
  CoverageResult,
  CoverageStatus,
  DomainCoverage,
  QueryCoverage
} from './types.ts'
import type { DatabaseSync } from 'node:sqlite'

const importCommand =
  'wotlk-data-mcp import [--lua DIR] [--dbc DIR] [--world SQL] [--offsets DIR] [--output PATH]'

type Domains = Map<string, CoverageStatus>

const inventories = new WeakMap<DatabaseSync, Domains>()

function uniqueTypes(table: string, column: string): string {
  return `
    WITH RECURSIVE types(type) AS (
      SELECT min(${column}) FROM ${table}
      UNION ALL
      SELECT (SELECT min(${column}) FROM ${table} WHERE ${column} > t.type)
      FROM types t WHERE t.type IS NOT NULL
    )
    SELECT type FROM types WHERE type IS NOT NULL
  `
}

function addRequestedTypes(db: DatabaseSync, domains: Domains, types: string[]): void {
  for (const type of types) {
    const status = domains.get(type)
    if (status && status !== 'missing') {
      continue
    }
    if (statement(db, 'SELECT 1 FROM records WHERE type = ? LIMIT 1').get(type)) {
      domains.set(type, status ? 'partial' : 'loaded')
    } else if (
      !status &&
      statement(
        db,
        `
        SELECT 1 FROM links WHERE from_type = ?
        UNION ALL SELECT 1 FROM links WHERE to_type = ? LIMIT 1
      `
      ).get(type, type)
    ) {
      domains.set(type, 'missing')
    }
  }
}

function readDomains(db: DatabaseSync, types?: string[]): Domains {
  const assignments = statement(
    db,
    `
    SELECT st.type, max(s.status = 'loaded') AS loaded, max(s.status <> 'loaded') AS gaps
    FROM source_types st INNER JOIN sources s ON s.id = st.source
    ${types ? `WHERE st.type IN (${placeholders(types.length)})` : ''}
    GROUP BY st.type
  `
  ).all(...(types ?? []))
  const domains: Domains = new Map()
  for (const row of assignments) {
    domains.set(textColumn(row, 'type'), row.loaded ? (row.gaps ? 'partial' : 'loaded') : 'missing')
  }
  if (types) {
    addRequestedTypes(db, domains, types)
    return domains
  }
  for (const row of db.prepare(uniqueTypes('records', 'type')).all()) {
    const type = textColumn(row, 'type')
    if (domains.get(type) !== 'loaded') {
      domains.set(type, domains.has(type) ? 'partial' : 'loaded')
    }
  }
  for (const column of ['from_type', 'to_type']) {
    for (const row of db.prepare(uniqueTypes('links', column)).all()) {
      const type = textColumn(row, 'type')
      if (!domains.has(type)) {
        domains.set(type, 'missing')
      }
    }
  }
  if (isSnapshot(db)) {
    inventories.set(db, domains)
  }
  return domains
}

function addMissingSources(db: DatabaseSync, entries: DomainCoverage[]): void {
  const gaps = new Map(
    entries.filter((entry) => entry.status !== 'loaded').map((entry) => [entry.type, entry])
  )
  const rows = statement(
    db,
    `
    SELECT st.type, s.id, s.input, s.status, s.reason
    FROM source_types st INNER JOIN sources s ON s.id = st.source
    WHERE st.type IN (${placeholders(gaps.size)}) AND s.status <> 'loaded'
    ORDER BY st.type, s.id
  `
  ).all(...gaps.keys())
  for (const row of rows) {
    const entry = gaps.get(textColumn(row, 'type'))
    if (entry && (row.status === 'missing' || row.status === 'skipped')) {
      entry.missing ??= []
      entry.missing.push({
        id: textColumn(row, 'id'),
        input: textColumn(row, 'input'),
        status: row.status,
        ...(typeof row.reason === 'string' ? { reason: row.reason } : {})
      })
    }
  }
}

function suggestTypes(db: DatabaseSync, unknown: string[]): Record<string, string[]> | undefined {
  if (!unknown.length) {
    return undefined
  }
  const choices = [...(inventories.get(db) ?? readDomains(db)).keys()]
  const entries = unknown
    .map((type) => [type, similarTerms(type, choices)] as const)
    .filter(([, suggestions]) => suggestions.length > 0)
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

export function lookupCoverage(
  db: DatabaseSync,
  { types, coverage: mode = 'compact' }: Pick<CoverageArgs, 'types' | 'coverage'>,
  listedTypes?: ReadonlySet<string>
): QueryCoverage {
  if (mode !== 'full' && mode !== 'compact') {
    throw new Error('coverage must be full or compact')
  }
  const statuses = inventories.get(db) ?? readDomains(db, types)
  const summarize = mode === 'compact' && (!types || listedTypes !== undefined)
  const domains: DomainCoverage[] = []
  const unknown: string[] = []
  const counts = { loaded: 0, partial: 0, missing: 0 }
  let hasGap = false
  for (const type of types ?? statuses.keys()) {
    const status = statuses.get(type)
    if (!status) {
      unknown.push(type)
    } else if (status !== 'loaded') {
      hasGap = true
    }
    counts[status ?? 'missing']++
    if (!summarize || listedTypes?.has(type)) {
      domains.push({ type, status: status ?? 'missing' })
    }
  }
  domains.sort((left, right) => compareNames(left.type, right.type))
  if (mode === 'full' && types && hasGap) {
    addMissingSources(db, domains)
  }
  const status =
    !counts.loaded && !counts.partial
      ? 'missing'
      : counts.partial || counts.missing
        ? 'partial'
        : 'loaded'
  const coverage: CoverageResult = { status, domains }
  if (summarize) {
    coverage.domainCounts = counts
  }
  if (status !== 'loaded' && (!types || hasGap)) {
    coverage.importCommand = importCommand
  }
  const suggestions = suggestTypes(db, unknown)
  return {
    coverage,
    ...(unknown.length > 0 && { unknownTypes: unknown }),
    ...(suggestions && { suggestions: { types: suggestions } })
  }
}
