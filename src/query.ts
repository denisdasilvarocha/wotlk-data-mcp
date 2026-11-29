import { createHash } from 'node:crypto'

import type { CatalogLink, CatalogRecord, Source } from './catalog-types.ts'
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite'

const defaultPageSize = 20
const maximumPageSize = 100
const importCommand =
  'wotlk-data-mcp import [--lua DIR] [--dbc DIR] [--world SQL] [--offsets DIR] [--output PATH]'

type Row = Record<string, SQLOutputValue>
type CoverageStatus = 'loaded' | 'partial' | 'missing'
type CoverageMode = 'full' | 'compact'
type Direction = 'outgoing' | 'incoming'

export interface RecordKey {
  type: string
  id: string
}

interface PageArgs {
  limit?: number
  cursor?: string
}

interface LookupArgs {
  coverage?: CoverageMode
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

export interface SearchArgs extends PageArgs, LookupArgs {
  query?: string
  match?: 'contains' | 'exact'
  types?: string[]
  filters?: SearchFilters
}

export interface RelationshipArgs extends RecordKey, PageArgs, LookupArgs {
  direction?: Direction | 'both'
  relation?: string
}

export interface CoverageArgs extends LookupArgs {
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
  domainCounts?: Record<CoverageStatus, number>
  sources?: Source[]
  importCommand?: string
}

interface QuerySuggestions {
  types?: Record<string, string[]>
  relation?: string[]
}

interface QueryCoverage {
  coverage: CoverageResult
  unknownTypes?: string[]
  suggestions?: QuerySuggestions
}

export type SearchSummary = Pick<CatalogRecord, 'type' | 'id' | 'name' | 'summary'>

export interface SearchResult extends QueryCoverage {
  records: SearchSummary[]
  nextCursor?: string
}

export interface DetailResult extends QueryCoverage {
  record: CatalogRecord | null
  source?: Source
}

export interface Relationship extends CatalogLink {
  direction: Direction
  record: SearchSummary | null
  fromAvailable: boolean
  targetAvailable: boolean
}

export interface RelationshipResult extends QueryCoverage {
  links: Relationship[]
  nextCursor?: string
  recordAvailable: boolean
  relationshipStatus: 'known' | 'unknown'
}

const itemFilters: Record<string, string> = {
  quality: 'quality = ?',
  armorSubclass: 'armor_subclass = ?',
  minRequiredLevel: 'required_level >= ?',
  maxRequiredLevel: 'required_level <= ?',
  minItemLevel: 'item_level >= ?',
  maxItemLevel: 'item_level <= ?'
}

const typeAliases = new Map([
  ['achievements', 'achievement'],
  ['areas', 'area'],
  ['creature', 'npc'],
  ['creatures', 'npc'],
  ['creature-spawn', 'npc-spawn'],
  ['creature-spawns', 'npc-spawn'],
  ['factions', 'faction'],
  ['gameobject', 'game-object'],
  ['gameobjects', 'game-object'],
  ['game-objects', 'game-object'],
  ['gameobject-spawn', 'game-object-spawn'],
  ['gameobject-spawns', 'game-object-spawn'],
  ['game-object-spawns', 'game-object-spawn'],
  ['instances', 'instance'],
  ['itemsets', 'item-set'],
  ['item-sets', 'item-set'],
  ['itemset', 'item-set'],
  ['items', 'item'],
  ['maps', 'map'],
  ['mounts', 'mount'],
  ['npc-spawns', 'npc-spawn'],
  ['npcs', 'npc'],
  ['pets', 'pet'],
  ['quests', 'quest'],
  ['spells', 'spell'],
  ['talents', 'talent'],
  ['trainers', 'trainer']
])

const recordTypesQuery = `
  WITH RECURSIVE record_types(type) AS (
    SELECT min(type) FROM records
    UNION ALL
    SELECT (SELECT min(type) FROM records r WHERE r.type > rt.type)
    FROM record_types rt WHERE rt.type IS NOT NULL
  )
  SELECT type FROM record_types WHERE type IS NOT NULL
`

export function stringArg(value: unknown, label: string, max = 256): string {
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

function normalizeType(value: string): string {
  const type = stringArg(value, 'type')
  const normalized = type
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_]+/g, '-')
  return typeAliases.get(normalized) ?? (normalized || type)
}

function normalizeTypes(types: string[] | undefined): string[] | undefined {
  if (types === undefined) {
    return undefined
  }
  if (!Array.isArray(types) || types.length === 0 || types.length > 1024) {
    throw new Error('types must contain 1 to 1024 record types')
  }
  return [...new Set(types.map(normalizeType))].toSorted()
}

export function pageSize(limit = defaultPageSize): number {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumPageSize) {
    throw new Error(`limit must be an integer from 1 to ${maximumPageSize}`)
  }
  return limit
}

export function cursorScope(parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('base64url')
}

export function encodeCursor(scope: string, ...position: string[]): string {
  return Buffer.from(JSON.stringify([scope, ...position])).toString('base64url')
}

export function decodeCursor(cursor: string, scope: string, positionSize: number): string[] {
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

export function textColumn(row: Row, key: string): string {
  const value = row[key]
  if (typeof value !== 'string') {
    throw new Error(`Invalid catalog text column: ${key}`)
  }
  return value
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseObject(row: Row, key: string): Record<string, unknown> {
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

function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  let beforePrevious = previous
  for (let row = 1; row <= left.length; row++) {
    const current = [row]
    for (let column = 1; column <= right.length; column++) {
      const cost = Number(left[row - 1] !== right[column - 1])
      let distance = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + cost
      )
      if (
        row > 1 &&
        column > 1 &&
        left[row - 1] === right[column - 2] &&
        left[row - 2] === right[column - 1]
      ) {
        distance = Math.min(distance, beforePrevious[column - 2] + 1)
      }
      current.push(distance)
    }
    beforePrevious = previous
    previous = current
  }
  return previous[right.length]
}

function similarTerms(term: string, choices: string[]): string[] {
  const maxDistance = Math.min(3, Math.max(1, Math.floor(term.length / 4)))
  return choices
    .filter((choice) => Math.abs(term.length - choice.length) <= maxDistance)
    .map((choice) => ({ choice, distance: editDistance(term, choice) }))
    .filter(({ distance }) => distance > 0 && distance <= maxDistance)
    .toSorted(
      (left, right) =>
        left.distance - right.distance || left.choice.localeCompare(right.choice, 'en')
    )
    .slice(0, 3)
    .map(({ choice }) => choice)
}

function suggestTypes(
  db: DatabaseSync,
  unknown: Set<string>
): Record<string, string[]> | undefined {
  if (unknown.size === 0) {
    return undefined
  }
  const choices = [
    ...new Set(
      [
        ...db.prepare('SELECT DISTINCT type FROM source_types').all(),
        ...db.prepare(recordTypesQuery).all()
      ].map((row) => textColumn(row, 'type'))
    )
  ]
  const entries = [...unknown]
    .map((type) => [type, similarTerms(type, choices)] as const)
    .filter(([, suggestions]) => suggestions.length > 0)
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

function lookupCoverage(
  db: DatabaseSync,
  { types, includeSources, coverage: mode = 'full' }: CoverageArgs,
  listedTypes: Set<string> = new Set()
): QueryCoverage {
  if (mode !== 'full' && mode !== 'compact') {
    throw new Error('coverage must be full or compact')
  }
  const compact = mode === 'compact'
  const includeGaps = types !== undefined && !compact
  const unknown = new Set(types)
  const domains = new Map<string, DomainCoverage>()
  for (const type of types ?? []) {
    domains.set(type, { type, status: 'missing' })
  }

  const assignments = db
    .prepare(`
    SELECT ${includeGaps ? 'st.type, s.id, s.input, s.status, s.reason' : 'DISTINCT st.type, s.status'}
    FROM source_types st INNER JOIN sources s ON s.id = st.source
    ${types ? `WHERE st.type IN (${placeholders(types.length)})` : ''}
    ORDER BY ${includeGaps ? 'st.type, s.id' : 'st.type, s.status'}
  `)
    .all(...(types ?? []))
  const loaded = new Set<string>()
  const gaps = new Set<string>()
  for (const row of assignments) {
    const type = textColumn(row, 'type')
    unknown.delete(type)
    const entry = domains.get(type) ?? { type, status: 'missing' }
    if (row.status === 'loaded') {
      loaded.add(type)
    } else if (row.status === 'skipped' || row.status === 'missing') {
      gaps.add(type)
      if (includeGaps) {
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
    for (const row of db.prepare(recordTypesQuery).all()) {
      const type = textColumn(row, 'type')
      if (!domains.has(type)) {
        domains.set(type, { type, status: 'loaded' })
      }
      loaded.add(type)
    }
  }
  const hasRecords = db.prepare('SELECT 1 FROM records WHERE type = ? LIMIT 1')
  for (const [type, entry] of domains) {
    if (loaded.has(type) || (types && hasRecords.get(type))) {
      entry.status = gaps.has(type) ? 'partial' : 'loaded'
      unknown.delete(type)
    }
  }
  if (unknown.size > 0) {
    const hasLink = db.prepare(`
      SELECT 1 FROM links WHERE from_type = ?
      UNION ALL SELECT 1 FROM links WHERE to_type = ? LIMIT 1
    `)
    for (const type of unknown) {
      if (hasLink.get(type, type)) {
        unknown.delete(type)
      }
    }
  }

  const entries = [...domains.values()].toSorted((left, right) =>
    left.type.localeCompare(right.type, 'en')
  )
  const domainCounts = { loaded: 0, partial: 0, missing: 0 }
  for (const { status } of entries) {
    domainCounts[status]++
  }
  const status =
    entries.length > 0 && domainCounts.loaded === entries.length
      ? 'loaded'
      : domainCounts.loaded + domainCounts.partial > 0
        ? 'partial'
        : 'missing'
  const result: CoverageResult = { status, domains: entries }
  if (compact && !types) {
    result.domains = entries.filter(({ type }) => listedTypes.has(type))
    result.domainCounts = domainCounts
  }
  if (
    status !== 'loaded' &&
    (!types || entries.some((entry) => entry.status !== 'loaded' && !unknown.has(entry.type)))
  ) {
    result.importCommand = importCommand
  }
  if (includeSources) {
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
  const typeSuggestions = suggestTypes(db, unknown)
  return {
    coverage: result,
    ...(unknown.size > 0 && { unknownTypes: [...unknown] }),
    ...(typeSuggestions && { suggestions: { types: typeSuggestions } })
  }
}

export function coverage(
  db: DatabaseSync,
  args: CoverageArgs = {}
): CoverageResult & Omit<QueryCoverage, 'coverage'> {
  const { coverage: result, ...navigation } = lookupCoverage(db, {
    ...args,
    types: normalizeTypes(args.types)
  })
  return { ...result, ...navigation }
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
  const match = args.match ?? 'contains'
  if (match !== 'contains' && match !== 'exact') {
    throw new Error('match must be contains or exact')
  }
  const { types, conditions, values } = configureFilters(
    args.filters ?? {},
    normalizeTypes(args.types)
  )
  const scope = cursorScope([
    'search',
    query,
    types,
    conditions,
    values,
    ...(match === 'exact' ? [match] : [])
  ])
  if (types?.length === 1) {
    conditions.push('type = ?')
    values.push(types[0])
  } else if (types) {
    conditions.push(`type IN (${placeholders(types.length)})`)
    values.push(...types)
  }
  const numericId = /^[0-9]+$/.test(query)
  const rankByMatch = query !== '' && !numericId && match === 'contains'
  if (numericId) {
    conditions.push('id_key = ?')
    values.push(query)
  } else if (query && match === 'exact') {
    conditions.push('name_key = ?')
    values.push(query)
  }

  const cursor = args.cursor === undefined ? undefined : decodeCursor(args.cursor, scope, 2)
  let anchor: Row | undefined
  if (cursor) {
    const rank = rankByMatch
      ? 'CASE WHEN name_key = ? OR id_key = ? THEN 0 WHEN instr(name_key, ?) = 1 THEN 1 ELSE 2 END'
      : '0'
    const anchorConditions = [...conditions, 'type = ?', 'id = ?']
    const anchorValues = [...values, ...cursor]
    if (rankByMatch) {
      anchorConditions.push('(instr(name_key, ?) > 0 OR id_key = ?)')
      anchorValues.push(query, query)
    }
    anchor = db
      .prepare(
        `SELECT name_key, ${rank} AS rank FROM records WHERE ${anchorConditions.join(' AND ')}`
      )
      .get(...(rankByMatch ? [query, query, query] : []), ...anchorValues)
    if (!anchor) {
      throw new Error('Invalid cursor for this catalog')
    }
  }

  const prefix = `${query.replaceAll(/[?*[]/g, '[$&]')}*`
  const excludeIds = '(type, id) NOT IN (SELECT type, id FROM records WHERE id_key = ?)'
  const tiers = rankByMatch
    ? [
        { conditions: ['(name_key = ? OR id_key = ?)'], values: [query, query] },
        {
          conditions: ['name_key > ?', 'name_key GLOB ?', excludeIds],
          values: [query, prefix, query]
        },
        { conditions: ['instr(name_key, ?) > 1', excludeIds], values: [query, query] }
      ]
    : [{ conditions: [], values: [] }]
  const order = 'name_key, type, id'
  const page: Row[] = []
  for (const [rank, tier] of tiers.entries()) {
    if (anchor && rank < Number(anchor.rank)) {
      continue
    }
    const tierConditions = [...conditions, ...tier.conditions]
    const tierValues: SQLInputValue[] = [...values, ...tier.values]
    if (anchor && cursor && rank === anchor.rank) {
      tierConditions.push(`(${order}) > (?, ?, ?)`)
      tierValues.push(anchor.name_key, ...cursor)
    }
    const where = tierConditions.length > 0 ? `WHERE ${tierConditions.join(' AND ')}` : ''
    // Read record payloads only after selecting the page of keys.
    const rows = db
      .prepare(`
      WITH page AS MATERIALIZED (
        SELECT ${order} FROM records ${where} ORDER BY ${order} LIMIT ?
      )
      SELECT r.type, r.id, r.name, r.summary
      FROM page p JOIN records r ON (r.type, r.id) = (p.type, p.id)
      ORDER BY p.name_key, p.type, p.id
    `)
      .all(...tierValues, limit + 1 - page.length)
    page.push(...rows)
    if (page.length > limit) {
      break
    }
  }
  const records = page.slice(0, limit).map(recordSummary)
  const last = records.at(-1)
  return {
    records,
    ...(last && page.length > limit ? { nextCursor: encodeCursor(scope, last.type, last.id) } : {}),
    ...lookupCoverage(
      db,
      { types, coverage: args.coverage },
      new Set(records.map(({ type }) => type))
    )
  }
}

export function detail(db: DatabaseSync, args: RecordKey & LookupArgs): DetailResult {
  const type = normalizeType(args.type)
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
  return {
    record,
    ...(source ? { source } : {}),
    ...lookupCoverage(db, { types: [type], coverage: args.coverage })
  }
}

export function relationships(db: DatabaseSync, args: RelationshipArgs): RelationshipResult {
  const type = normalizeType(args.type)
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
  const endpointBindings = { $type: type, $id: id }
  const bindings = {
    ...endpointBindings,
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
  const context = lookupCoverage(db, { types: [...types], coverage: args.coverage })
  const relationSuggestions =
    relation !== undefined && links.length === 0 && position === undefined
      ? similarTerms(
          relation.toLowerCase().replaceAll(/[\s_]+/g, '-'),
          db
            .prepare(`SELECT DISTINCT l.relation FROM links l WHERE ${endpoint}`)
            .all(endpointBindings)
            .map((row) => textColumn(row, 'relation'))
        )
      : []
  const last = rows[limit - 1]
  return {
    links,
    ...(rows.length > limit ? { nextCursor: encodeCursor(scope, String(last.link_id)) } : {}),
    recordAvailable,
    relationshipStatus: links.length > 0 ? 'known' : 'unknown',
    ...context,
    ...(relationSuggestions.length > 0 && {
      suggestions: { ...context.suggestions, relation: relationSuggestions }
    })
  }
}
