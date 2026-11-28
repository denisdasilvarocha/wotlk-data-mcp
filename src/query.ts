import { createHash } from 'node:crypto'

import type { CatalogLink, CatalogRecord, Source } from './catalog-types.ts'
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite'

const defaultPageSize = 20
const maximumPageSize = 100
const importCommand =
  'wotlk-data-mcp import [--lua DIR] [--dbc DIR] [--world SQL] [--offsets DIR] [--output PATH]'

type Row = Record<string, SQLOutputValue>
type CoverageStatus = 'loaded' | 'partial' | 'missing'
type Direction = 'outgoing' | 'incoming'

export interface RecordKey {
  type: string
  id: string
}

interface PageArgs {
  limit?: number
  cursor?: string
}

export interface SearchFilters {
  quality?: number
  armorSubclass?: number
  minRequiredLevel?: number
  maxRequiredLevel?: number
  minItemLevel?: number
  maxItemLevel?: number
  subsystem?: string
}

export interface SearchArgs extends PageArgs {
  query?: string
  types?: string[]
  filters?: SearchFilters
}

export interface RelationshipArgs extends RecordKey, PageArgs {
  direction?: Direction | 'both'
  relation?: string
}

export interface CoverageArgs {
  types?: string[]
  includeSources?: boolean
}

interface DomainCoverage {
  type: string
  status: CoverageStatus
  missing?: (Pick<Source, 'id' | 'input' | 'reason'> & { status: 'skipped' | 'missing' })[]
}

export interface CoverageResult {
  status: CoverageStatus
  domains: DomainCoverage[]
  sources?: Source[]
  importCommand?: string
}

export type SearchSummary = Pick<CatalogRecord, 'type' | 'id' | 'name' | 'summary'>

export interface SearchResult {
  records: SearchSummary[]
  nextCursor?: string
  coverage: CoverageResult
}

export interface DetailResult {
  record: CatalogRecord | null
  source?: Source
  coverage: CoverageResult
}

export interface Relationship extends CatalogLink {
  direction: Direction
  record: SearchSummary | null
  fromAvailable: boolean
  targetAvailable: boolean
}

export interface RelationshipResult {
  links: Relationship[]
  nextCursor?: string
  recordAvailable: boolean
  relationshipStatus: 'known' | 'unknown'
  coverage: CoverageResult
}

const itemFilters: Record<string, string> = {
  quality: 'quality = ?',
  armorSubclass: 'armor_subclass = ?',
  minRequiredLevel: 'required_level >= ?',
  maxRequiredLevel: 'required_level <= ?',
  minItemLevel: 'item_level >= ?',
  maxItemLevel: 'item_level <= ?'
}

function stringArg(value: unknown, label: string, max = 256): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > max ||
    value.includes('\0')
  ) {
    throw new Error(`${label} must be a nonempty string of at most ${max} characters`)
  }
  return value
}

function normalizeTypes(types: string[] | undefined): string[] | undefined {
  if (types === undefined) {
    return undefined
  }
  if (!Array.isArray(types) || types.length === 0 || types.length > 1024) {
    throw new Error('types must contain 1 to 1024 record types')
  }
  return [...new Set(types.map((type) => stringArg(type, 'type')))].toSorted()
}

function pageSize(limit = defaultPageSize): number {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumPageSize) {
    throw new Error(`limit must be an integer from 1 to ${maximumPageSize}`)
  }
  return limit
}

function cursorScope(parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('base64url')
}

function encodeCursor(scope: string, ...position: string[]): string {
  return Buffer.from(JSON.stringify([scope, ...position])).toString('base64url')
}

function decodeCursor(cursor: string, scope: string, positionSize: number): string[] {
  if (typeof cursor !== 'string' || cursor.length > 4096 || !/^[\w-]+$/.test(cursor)) {
    throw new Error('Invalid cursor')
  }
  try {
    const bytes = Buffer.from(cursor, 'base64url')
    const data: unknown = JSON.parse(bytes.toString())
    if (
      bytes.toString('base64url') === cursor &&
      Array.isArray(data) &&
      data[0] === scope &&
      data.length === positionSize + 1 &&
      data.every((value: unknown): value is string => typeof value === 'string' && value.length > 0)
    ) {
      return data.slice(1)
    }
  } catch {
    throw new Error('Invalid cursor')
  }
  throw new Error('Invalid cursor for this query')
}

function placeholders(length: number): string {
  return Array.from({ length }, () => '?').join(', ')
}

function textColumn(row: Row, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') {
    throw new Error(`Invalid catalog text column: ${key}`)
  }
  return value
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseObject(row: Row, key: string): Record<string, unknown> {
  const value: unknown = JSON.parse(textColumn(row, key))
  if (!isObject(value)) {
    throw new Error(`Invalid catalog object column: ${key}`)
  }
  return value
}

function recordSummary(row: Row): SearchSummary {
  return {
    type: textColumn(row, 'type'),
    id: textColumn(row, 'id'),
    name: textColumn(row, 'name'),
    ...(row.summary === null ? {} : { summary: parseObject(row, 'summary') })
  }
}

function sourceFromRow(row: Row): Source {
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

export function coverage(db: DatabaseSync, args: CoverageArgs = {}): CoverageResult {
  const types = normalizeTypes(args.types)
  const domains = new Map<string, DomainCoverage>()
  for (const type of types ?? []) {
    domains.set(type, { type, status: 'missing' })
  }

  const assignments = db
    .prepare(`
    SELECT ${types ? 'st.type, s.id, s.input, s.status, s.reason' : 'DISTINCT st.type, s.status'}
    FROM source_types st INNER JOIN sources s ON s.id = st.source
    ${types ? `WHERE st.type IN (${placeholders(types.length)})` : ''}
    ORDER BY ${types ? 'st.type, s.id' : 'st.type, s.status'}
  `)
    .all(...(types ?? []))
  const loaded = new Set<string>()
  const gaps = new Set<string>()
  for (const row of assignments) {
    const type = textColumn(row, 'type')
    const entry = domains.get(type) ?? { type, status: 'missing' }
    if (row.status === 'loaded') {
      loaded.add(type)
    } else if (row.status === 'skipped' || row.status === 'missing') {
      gaps.add(type)
      if (types) {
        entry.missing ??= []
        entry.missing.push({
          id: textColumn(row, 'id'),
          input: textColumn(row, 'input'),
          status: row.status,
          ...(typeof row.reason === 'string' ? { reason: row.reason } : {})
        })
      }
    }
    domains.set(type, entry)
  }

  if (!types) {
    const present = db
      .prepare(`
      WITH RECURSIVE record_types(type) AS (
        SELECT min(type) FROM records
        UNION ALL
        SELECT (SELECT min(type) FROM records r WHERE r.type > rt.type)
        FROM record_types rt WHERE rt.type IS NOT NULL
      )
      SELECT type FROM record_types WHERE type IS NOT NULL
    `)
      .all()
    for (const row of present) {
      const type = textColumn(row, 'type')
      if (!domains.has(type)) {
        domains.set(type, { type, status: 'loaded' })
      }
      loaded.add(type)
    }
  }
  const hasRecords = db.prepare('SELECT 1 FROM records WHERE type = ? LIMIT 1')
  for (const [type, entry] of domains) {
    if (loaded.has(type) || hasRecords.get(type)) {
      entry.status = gaps.has(type) ? 'partial' : 'loaded'
    }
  }

  const entries = [...domains.values()].toSorted((left, right) =>
    left.type.localeCompare(right.type, 'en')
  )
  const status =
    entries.length > 0 && entries.every((entry) => entry.status === 'loaded')
      ? 'loaded'
      : entries.some((entry) => entry.status !== 'missing')
        ? 'partial'
        : 'missing'
  const result: CoverageResult = { status, domains: entries }
  if (status !== 'loaded') {
    result.importCommand = importCommand
  }
  if (args.includeSources) {
    const sources = db
      .prepare(`
      SELECT s.* FROM sources s
      ${types ? `WHERE EXISTS (SELECT 1 FROM source_types st WHERE st.source = s.id AND st.type IN (${placeholders(types.length)}))` : ''}
      ORDER BY s.id
    `)
      .all(...(types ?? []))
      .map(sourceFromRow)
    const byId = new Map(sources.map((source) => [source.id, source]))
    for (const row of db
      .prepare('SELECT source, type FROM source_types ORDER BY source, type')
      .all()) {
      byId.get(textColumn(row, 'source'))?.types.push(textColumn(row, 'type'))
    }
    result.sources = sources
  }
  return result
}

function configureFilters(
  filters: SearchFilters,
  types: string[] | undefined
): {
  types: string[] | undefined
  conditions: string[]
  values: SQLInputValue[]
} {
  const conditions: string[] = []
  const values: SQLInputValue[] = []
  let filterType: 'item' | 'offset' | undefined
  if (!isObject(filters)) {
    throw new Error('filters must be an object')
  }
  for (const key of Object.keys(filters).toSorted()) {
    if (key !== 'subsystem' && !Object.hasOwn(itemFilters, key)) {
      throw new Error(`Unsupported filter: ${key}`)
    }
    const value = filters[key]
    if (value === undefined) {
      continue
    }
    if (key === 'subsystem') {
      if (filterType === 'item') {
        throw new Error('subsystem cannot be combined with item filters')
      }
      filterType = 'offset'
      conditions.push('subsystem = ?')
      values.push(stringArg(value, key).toLowerCase())
    } else {
      if (filterType === 'offset') {
        throw new Error('item filters cannot be combined with subsystem')
      }
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error(`${key} must be a nonnegative integer`)
      }
      filterType = 'item'
      conditions.push(itemFilters[key])
      values.push(value)
    }
  }
  const { minRequiredLevel, maxRequiredLevel, minItemLevel, maxItemLevel } = filters
  if (
    typeof minRequiredLevel === 'number' &&
    typeof maxRequiredLevel === 'number' &&
    minRequiredLevel > maxRequiredLevel
  ) {
    throw new Error('minRequiredLevel must be at most maxRequiredLevel')
  }
  if (
    typeof minItemLevel === 'number' &&
    typeof maxItemLevel === 'number' &&
    minItemLevel > maxItemLevel
  ) {
    throw new Error('minItemLevel must be at most maxItemLevel')
  }
  if (filterType && types?.some((type) => type !== filterType)) {
    throw new Error(`The supplied filters require the ${filterType} record type`)
  }
  return { types: filterType ? [filterType] : types, conditions, values }
}

export function search(db: DatabaseSync, args: SearchArgs = {}): SearchResult {
  const query =
    args.query === undefined || args.query === ''
      ? ''
      : stringArg(args.query, 'query').trim().toLowerCase()
  const limit = pageSize(args.limit)
  const { types, conditions, values } = configureFilters(
    args.filters ?? {},
    normalizeTypes(args.types)
  )
  const scope = cursorScope(['search', query, types, conditions, values])
  if (types?.length === 1) {
    conditions.push('type = ?')
    values.push(types[0])
  } else if (types) {
    conditions.push(`type IN (${placeholders(types.length)})`)
    values.push(...types)
  }
  const numericId = /^[0-9]+$/.test(query)
  const rankByMatch = query !== '' && !numericId
  if (numericId) {
    conditions.push('id_key = ?')
    values.push(query)
  } else if (query) {
    conditions.push('(instr(name_key, ?) > 0 OR id_key = ?)')
    values.push(query, query)
  }

  const rank = rankByMatch
    ? ', CASE WHEN name_key = ? OR id_key = ? THEN 0 WHEN instr(name_key, ?) = 1 THEN 1 ELSE 2 END AS rank'
    : ''
  const order = rankByMatch ? 'rank, name_key, type, id' : 'name_key, type, id'
  const rankValues = rankByMatch ? [query, query, query] : []
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
  const fields = `type, id, name, name_key, summary${rank}`
  const cursor = args.cursor === undefined ? undefined : decodeCursor(args.cursor, scope, 2)
  let position: SQLInputValue[] = []
  if (cursor) {
    const keyCondition =
      conditions.length > 0 ? `${where} AND type = ? AND id = ?` : 'WHERE type = ? AND id = ?'
    const anchor = db
      .prepare(`SELECT ${fields} FROM records ${keyCondition}`)
      .get(...rankValues, ...values, ...cursor)
    if (!anchor) {
      throw new Error('Invalid cursor for this catalog')
    }
    position = [anchor.name_key, ...cursor]
    if (rankByMatch) {
      position.unshift(anchor.rank)
    }
  }

  const selected = `SELECT ${fields} FROM records ${where}`
  const pageQuery = cursor
    ? `SELECT * FROM (${selected}) WHERE (${order}) > (${placeholders(position.length)})`
    : selected
  const page = db
    .prepare(`${pageQuery} ORDER BY ${order} LIMIT ?`)
    .all(...rankValues, ...values, ...position, limit + 1)
  const records = page.slice(0, limit).map(recordSummary)
  const last = records.at(-1)
  return {
    records,
    ...(last && page.length > limit ? { nextCursor: encodeCursor(scope, last.type, last.id) } : {}),
    coverage: coverage(db, { types })
  }
}

export function detail(db: DatabaseSync, args: RecordKey): DetailResult {
  const type = stringArg(args.type, 'type')
  const id = stringArg(args.id, 'id', 1024)
  const row = db.prepare('SELECT * FROM records WHERE type = ? AND id = ?').get(type, id)
  const record = row
    ? {
        ...recordSummary(row),
        source: textColumn(row, 'source'),
        locator: textColumn(row, 'locator'),
        ...(row.detail === null ? {} : { detail: parseObject(row, 'detail') })
      }
    : null
  const sourceRow = record && db.prepare('SELECT * FROM sources WHERE id = ?').get(record.source)
  const source = sourceRow ? sourceFromRow(sourceRow) : undefined
  if (source) {
    source.types = db
      .prepare('SELECT type FROM source_types WHERE source = ? ORDER BY type')
      .all(source.id)
      .map((assignment) => textColumn(assignment, 'type'))
  }
  return { record, ...(source ? { source } : {}), coverage: coverage(db, { types: [type] }) }
}

export function relationships(db: DatabaseSync, args: RelationshipArgs): RelationshipResult {
  const type = stringArg(args.type, 'type')
  const id = stringArg(args.id, 'id', 1024)
  const direction = args.direction ?? 'both'
  if (direction !== 'both' && direction !== 'outgoing' && direction !== 'incoming') {
    throw new Error('direction must be outgoing, incoming, or both')
  }
  const relation = args.relation === undefined ? undefined : stringArg(args.relation, 'relation')
  const limit = pageSize(args.limit)
  const scope = cursorScope(['relationships', type, id, direction, relation])
  const position = args.cursor === undefined ? undefined : decodeCursor(args.cursor, scope, 1)[0]
  const linkId = position === undefined ? 0 : Number(position)
  const outgoing = 'l.from_type = $type AND l.from_id = $id'
  const incoming = 'l.to_type = $type AND l.to_id = $id'
  const isOutgoing =
    direction === 'outgoing' ? '1' : direction === 'incoming' ? '0' : `(${outgoing})`
  const endpoint =
    direction === 'both'
      ? `((${outgoing}) OR (${incoming}))`
      : direction === 'outgoing'
        ? outgoing
        : incoming
  const predicate = `${endpoint}${relation === undefined ? '' : ' AND l.relation = $relation'}`
  const bindings = {
    $type: type,
    $id: id,
    ...(relation === undefined ? {} : { $relation: relation })
  }
  if (
    position !== undefined &&
    (!Number.isSafeInteger(linkId) ||
      linkId < 1 ||
      String(linkId) !== position ||
      !db
        .prepare(`SELECT 1 FROM links l WHERE ${predicate} AND l.link_id = $linkId`)
        .get({ ...bindings, $linkId: linkId }))
  ) {
    throw new Error('Invalid cursor for this catalog')
  }
  const recordAvailable =
    db.prepare('SELECT 1 FROM records WHERE type = ? AND id = ?').get(type, id) !== undefined
  const rows = db
    .prepare(`
    SELECT l.*, ${isOutgoing} AS outgoing, r.type, r.id, r.name, r.summary
    FROM links l
    LEFT JOIN records r ON (
      r.type = CASE WHEN ${isOutgoing} THEN l.to_type ELSE l.from_type END AND
      r.id = CASE WHEN ${isOutgoing} THEN l.to_id ELSE l.from_id END
    )
    WHERE ${predicate} AND l.link_id > $linkId
    ORDER BY l.link_id LIMIT $limit
  `)
    .all({ ...bindings, $linkId: linkId, $limit: limit + 1 })
  const links: Relationship[] = []
  for (const row of rows.slice(0, limit)) {
    const fromQuery = row.outgoing === 1
    const record = row.type === null ? null : recordSummary(row)
    links.push({
      fromType: textColumn(row, 'from_type'),
      fromId: textColumn(row, 'from_id'),
      relation: textColumn(row, 'relation'),
      toType: textColumn(row, 'to_type'),
      toId: textColumn(row, 'to_id'),
      source: textColumn(row, 'source'),
      ...(row.detail === null ? {} : { detail: parseObject(row, 'detail') }),
      direction: fromQuery ? 'outgoing' : 'incoming',
      record,
      fromAvailable: fromQuery ? recordAvailable : record !== null,
      targetAvailable: fromQuery ? record !== null : recordAvailable
    })
  }
  const types = new Set([type])
  for (const link of links) {
    types.add(link.fromType)
    types.add(link.toType)
  }
  const last = rows[limit - 1]
  return {
    links,
    ...(rows.length > limit ? { nextCursor: encodeCursor(scope, String(last.link_id)) } : {}),
    recordAvailable,
    relationshipStatus: links.length > 0 ? 'known' : 'unknown',
    coverage: coverage(db, { types: [...types] })
  }
}
