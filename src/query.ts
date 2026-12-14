import {
  acquisitionDetail,
  createsItemFilter,
  derivedVendorSales,
  directFilters,
  directVendorItemPredicate,
  lootPaths,
  saleCursorPosition,
  saleCursorValue,
  sourceDomains,
  vendorItemPredicate
} from './acquisition.ts'
import { offsetSummary } from './offset-evidence.ts'
import {
  cursorScope,
  decodeCursor,
  encodeCursor,
  isObject,
  normalizeApostrophes,
  pageSize,
  parseObject,
  stringArg,
  textColumn
} from './query-primitives.ts'
import { statement } from './statements.ts'

import type { CatalogLink, CatalogRecord, Source } from './catalog-types.ts'
import type { Row } from './query-primitives.ts'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'

const importCommand =
  'wotlk-data-mcp import [--lua DIR] [--dbc DIR] [--world SQL] [--offsets DIR] [--output PATH]'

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
  inventoryType?: number
  acquisitionMethod?: keyof typeof sourceDomains
  minRequiredLevel?: number
  maxRequiredLevel?: number
  minItemLevel?: number
  maxItemLevel?: number
  subsystem?: string
  spellRank?: number
}

export interface SearchArgs extends PageArgs, LookupArgs {
  query?: string
  match?: 'contains' | 'exact' | 'prefix'
  types?: string[]
  filters?: SearchFilters
}

export interface RelationshipArgs extends RecordKey, PageArgs, LookupArgs {
  view?: 'detail' | 'summary'
  direction?: Direction | 'both'
  relation?: string
}

export interface CoverageArgs extends LookupArgs, PageArgs {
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
  records?: SuggestedRecord[]
  relation?: string[]
}

interface QueryCoverage {
  coverage: CoverageResult
  unknownTypes?: string[]
  suggestions?: QuerySuggestions
}

export type SearchSummary = Pick<CatalogRecord, 'type' | 'id' | 'name' | 'summary'>

type CraftingSpell = Pick<CatalogRecord, 'id'> &
  Partial<Pick<CatalogRecord, 'name' | 'source' | 'locator'>>

export interface SearchResult extends QueryCoverage {
  records: (SearchSummary &
    Partial<Pick<CatalogRecord, 'source' | 'locator'>> & { craftingSpells?: CraftingSpell[] })[]
  nextCursor?: string
}

type CompactRecord = Omit<CatalogRecord, 'detail'>
type DetailArgs = RecordKey & LookupArgs & { view?: 'full' | 'compact' }

interface CompactDetailResult extends QueryCoverage {
  record: CompactRecord | null
}

export interface DetailResult extends QueryCoverage {
  record: CatalogRecord | null
  source?: Source
}

export interface Relationship extends CatalogLink {
  locator?: string
  direction: Direction
  record: SearchSummary | null
  fromAvailable: boolean
  targetAvailable: boolean
}

interface RelationshipContext extends QueryCoverage {
  recordAvailable: boolean
  relationshipStatus: 'known' | 'unknown'
}

export interface RelationshipResult extends RelationshipContext {
  links: Relationship[]
  nextCursor?: string
}

interface RelationshipSummary extends RelationshipContext {
  groups: { direction: Direction; relation: string; relatedType: string; count: number }[]
}

const itemFilters: Record<string, string> = {
  quality: 'quality = ?',
  armorSubclass: 'armor_subclass = ?',
  inventoryType: "json_extract(summary, '$.inventoryType') = ?",
  minRequiredLevel: 'required_level >= ?',
  maxRequiredLevel: 'required_level <= ?',
  minItemLevel: 'item_level >= ?',
  maxItemLevel: 'item_level <= ?'
}

const filterTypes = new Map<string, string>([
  ...Object.keys(itemFilters).map((key): [string, string] => [key, 'item']),
  ['acquisitionMethod', 'item'],
  ['subsystem', 'offset'],
  ['spellRank', 'spell']
])
const recordAliases = new Map<string, RecordKey>([['icc', { type: 'map', id: '631' }]])
const offsetNote =
  "CASE WHEN r.type = 'offset' THEN json_extract(r.detail, '$.note') END AS offset_note"
const searchOrder = 'name_key, type, id'

function directItemPredicate(filter: string): string {
  return `EXISTS (SELECT 1 FROM links WHERE to_type = 'item' AND to_id = r.id AND ${filter})`
}

const craftItemPredicate = directItemPredicate(directFilters.craft)
const legacyCraftItemPredicate = directItemPredicate(createsItemFilter)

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

const linkTypesQuery = `
  WITH RECURSIVE from_types(type) AS (
    SELECT min(from_type) FROM links INDEXED BY links_from
    UNION ALL
    SELECT (SELECT min(from_type) FROM links INDEXED BY links_from WHERE from_type > ft.type)
    FROM from_types ft WHERE ft.type IS NOT NULL
  ), to_types(type) AS (
    SELECT min(to_type) FROM links INDEXED BY links_to
    UNION ALL
    SELECT (SELECT min(to_type) FROM links INDEXED BY links_to WHERE to_type > tt.type)
    FROM to_types tt WHERE tt.type IS NOT NULL
  )
  SELECT type FROM from_types WHERE type IS NOT NULL
  UNION SELECT type FROM to_types WHERE type IS NOT NULL
`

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

function placeholders(length: number): string {
  return Array.from({ length }, () => '?').join(', ')
}

function recordSummary(row: Row): SearchSummary {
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
    .filter(({ distance }) => distance <= maxDistance)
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
        ...db.prepare(recordTypesQuery).all(),
        ...db.prepare(linkTypesQuery).all()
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
  { types, coverage: mode = 'compact' }: Pick<CoverageArgs, 'types' | 'coverage'>,
  listedTypes?: ReadonlySet<string>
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

  const assignments = statement(
    db,
    `
    SELECT ${includeGaps ? 'st.type, s.id, s.input, s.status, s.reason' : 'DISTINCT st.type, s.status'}
    FROM source_types st INNER JOIN sources s ON s.id = st.source
    ${types ? `WHERE st.type IN (${placeholders(types.length)})` : ''}
    ORDER BY ${includeGaps ? 'st.type, s.id' : 'st.type, s.status'}
  `
  ).all(...(types ?? []))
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
    for (const row of db.prepare(linkTypesQuery).all()) {
      const type = textColumn(row, 'type')
      if (!domains.has(type)) {
        domains.set(type, { type, status: 'missing' })
      }
    }
  }
  const hasRecords = statement(db, 'SELECT 1 FROM records WHERE type = ? LIMIT 1')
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

  const summarize = compact && (!types || listedTypes !== undefined)
  const entries: DomainCoverage[] = []
  const domainCounts = { loaded: 0, partial: 0, missing: 0 }
  let hasKnownGap = false
  for (const entry of domains.values()) {
    domainCounts[entry.status]++
    if (entry.status !== 'loaded' && !unknown.has(entry.type)) {
      hasKnownGap = true
    }
    if (!summarize || listedTypes?.has(entry.type)) {
      entries.push(entry)
    }
  }
  entries.sort((left, right) => left.type.localeCompare(right.type, 'en'))
  const status =
    domains.size > 0 && domainCounts.loaded === domains.size
      ? 'loaded'
      : domainCounts.loaded + domainCounts.partial > 0
        ? 'partial'
        : 'missing'
  const result: CoverageResult = { status, domains: entries }
  if (summarize) {
    result.domainCounts = domainCounts
  }
  if (status !== 'loaded' && (!types || hasKnownGap)) {
    result.importCommand = importCommand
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
  if (
    after !== undefined &&
    !db
      .prepare(`SELECT 1 FROM sources s WHERE s.id = ? AND ${typePredicate}`)
      .get(after, ...(types ?? []))
  ) {
    throw new Error('Invalid cursor for this catalog')
  }
  const rows = db
    .prepare(`
    SELECT s.* FROM sources s WHERE ${after === undefined ? '' : 's.id > ? AND '}${typePredicate}
    ORDER BY s.id LIMIT ?
  `)
    .all(...(after === undefined ? [] : [after]), ...(types ?? []), limit + 1)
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
  let filterType: string | undefined
  let acquisitionCondition: string | undefined
  if (!isObject(filters)) {
    throw new Error('filters must be an object')
  }
  for (const key of Object.keys(filters).toSorted()) {
    const type = filterTypes.get(key)
    if (!type) {
      throw new Error(`Unsupported filter: ${key}`)
    }
    const value = filters[key]
    if (value === undefined) {
      continue
    }
    if (filterType && filterType !== type) {
      throw new Error('Item, subsystem, and spellRank filters cannot be combined')
    }
    filterType = type
    if (key === 'subsystem') {
      conditions.push('subsystem = ?')
      values.push(stringArg(value, key).toLowerCase())
      continue
    }
    if (key === 'acquisitionMethod') {
      if (value === 'loot') {
        acquisitionCondition = `EXISTS (${lootPaths('r.id')} SELECT 1 FROM owners)`
      } else if (value === 'vendor') {
        acquisitionCondition = vendorItemPredicate
      } else if (value === 'craft' || value === 'quest') {
        acquisitionCondition =
          value === 'craft' ? craftItemPredicate : directItemPredicate(directFilters.quest)
      } else {
        throw new Error('acquisitionMethod must be craft, vendor, quest, or loot')
      }
      continue
    }
    const min = key === 'spellRank' ? 1 : 0
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
      throw new Error(`${key} must be a ${min ? 'positive' : 'nonnegative'} integer`)
    }
    if (key === 'spellRank') {
      conditions.push("json_extract(summary, '$.NameSubtext_lang') = ?")
      values.push(`Rank ${value}`)
    } else {
      conditions.push(itemFilters[key])
      values.push(value)
    }
  }
  if (acquisitionCondition) {
    conditions.push(acquisitionCondition)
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

interface SearchPredicate {
  conditions: string[]
  values: SQLInputValue[]
  substring?: true
}

function searchTiers(
  db: DatabaseSync,
  query: string,
  match: SearchArgs['match'],
  alias?: RecordKey
): SearchPredicate[] {
  if (!query) {
    return [{ conditions: [], values: [] }]
  }
  if (match !== 'prefix' && /^[0-9]+$/.test(query)) {
    return [{ conditions: ['id_key = ?'], values: [query] }]
  }

  const pattern = query.replaceAll(/[?*[]/g, '[$&]').replaceAll("'", "['‘’]")
  const hasApostrophe = query.includes("'")
  const exactName = hasApostrophe ? 'name_key GLOB ?' : 'name_key = ?'
  const exactKey = hasApostrophe ? pattern : query
  const prefix = `${pattern}*`
  const aliasMatch = alias ? ' OR (type = ? AND id = ?)' : ''
  const aliasValues = alias ? [alias.type, alias.id] : []
  if (match === 'exact') {
    return [{ conditions: [`(${exactName}${aliasMatch})`], values: [exactKey, ...aliasValues] }]
  }
  if (match === 'prefix') {
    return [{ conditions: [`(name_key GLOB ?${aliasMatch})`], values: [prefix, ...aliasValues] }]
  }

  const idMatches = `SELECT type, id FROM records WHERE id_key ${hasApostrophe ? 'GLOB' : '='} ?`
  const hasId = statement(db, idMatches).get(exactKey)
  const exactId = hasApostrophe ? `(type, id) IN (${idMatches})` : 'id_key = ?'
  const idMatch = hasId ? ` OR ${exactId}` : ''
  const extraValues = hasId ? [exactKey, ...aliasValues] : aliasValues
  const exclusions = [
    ...(hasId ? [`(type, id) NOT IN (${idMatches})`] : []),
    ...(alias ? ['NOT (type = ? AND id = ?)'] : [])
  ]
  const substring = hasApostrophe
    ? { conditions: ['name_key GLOB ?', 'name_key NOT GLOB ?'], values: [`?*${pattern}*`, prefix] }
    : { conditions: ['instr(name_key, ?) > 1'], values: [query] }
  return [
    {
      conditions: [`(${exactName}${idMatch}${aliasMatch})`],
      values: [exactKey, ...extraValues]
    },
    {
      conditions: ['name_key GLOB ?', `NOT (${exactName})`, ...exclusions],
      values: [prefix, exactKey, ...extraValues]
    },
    {
      conditions: [...substring.conditions, ...exclusions],
      values: [...substring.values, ...extraValues],
      substring: true
    }
  ]
}

function substringCandidate(db: DatabaseSync, query: string): string | undefined {
  const chars = Array.from(query)
  const last = chars.length - 3
  if (
    last < 0 ||
    !db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'record_name_search'").get()
  ) {
    return undefined
  }
  const grams = new Set(
    [0, last >>> 1, last].map((start) => chars.slice(start, start + 3).join(''))
  )
  return [...grams].map((gram) => `"${gram.replaceAll('"', '""')}"`).join(' ')
}

type SuggestedRecord = Pick<CatalogRecord, 'type' | 'id' | 'name'>

function suggestRecords(
  db: DatabaseSync,
  query: string,
  types: string[] | undefined,
  filters: SearchPredicate
): SuggestedRecord[] {
  if (query.length < 4 || query.length > 64 || !/^[a-z]{3}/.test(query)) {
    return []
  }
  const leadingType = types?.length === 1 ? types : []
  const typeConstraint = leadingType.length ? 'type = ? AND' : ''
  const where = ['type = ?', 'id = ?', ...filters.conditions].join(' AND ')
  const findName = db.prepare(`SELECT name FROM records r WHERE ${where}`)
  const statements = [
    ['<', 'name_key DESC, type DESC, id DESC'],
    ['>=', searchOrder]
  ].map(([comparison, order]) =>
    db.prepare(`
      SELECT ${searchOrder} FROM records
      WHERE ${typeConstraint} name_key GLOB ? AND name_key ${comparison} ?
      ORDER BY ${order} LIMIT 32
    `)
  )
  const [first, second, third] = query
  const pivots = new Set([
    query,
    `${second}${first}${query.slice(2)}`,
    `${first}${third}${second}${query.slice(3)}`,
    query.slice(1)
  ])
  const maxDistance = query.length < 8 ? 1 : 2
  const candidates = new Map<string, SuggestedRecord & { distance: number }>()
  for (const pivot of pivots) {
    const prefix = `${pivot.slice(0, 2)}*`
    for (const candidatesQuery of statements) {
      for (const row of candidatesQuery.all(...leadingType, prefix, pivot)) {
        const key = normalizeApostrophes(textColumn(row, 'name_key'))
        if (Math.abs(key.length - query.length) > maxDistance) {
          continue
        }
        const distance = editDistance(query, key)
        if (distance < 1 || distance > maxDistance) {
          continue
        }
        const type = textColumn(row, 'type')
        const id = textColumn(row, 'id')
        const match = findName.get(type, id, ...filters.values)
        if (!match) {
          continue
        }
        candidates.set(JSON.stringify([type, id]), {
          type,
          id,
          name: textColumn(match, 'name'),
          distance
        })
      }
    }
  }
  return [...candidates.values()]
    .toSorted(
      (a, b) =>
        a.distance - b.distance ||
        a.name.localeCompare(b.name, 'en') ||
        a.type.localeCompare(b.type, 'en') ||
        a.id.localeCompare(b.id, 'en')
    )
    .slice(0, 3)
    .map(({ type, id, name }) => ({ type, id, name }))
}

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
  const { types, conditions, values } = configureFilters(
    args.filters ?? {},
    normalizeTypes(args.types)
  )
  const scope = cursorScope([
    'search',
    query,
    types,
    conditions.map((condition) => {
      if (condition === vendorItemPredicate) {
        return directVendorItemPredicate
      }
      return condition === craftItemPredicate ? legacyCraftItemPredicate : condition
    }),
    values,
    ...(match === 'contains' ? [] : [match])
  ])
  if (types?.length === 1) {
    conditions.push('type = ?')
    values.push(types[0])
  } else if (types) {
    conditions.push(`type IN (${placeholders(types.length)})`)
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
  const cursor = args.cursor === undefined ? undefined : decodeCursor(args.cursor, scope, 2)
  let anchor: Row | undefined
  const page: Row[] = []
  for (const tier of tiers) {
    const tierConditions = [...tier.conditions, ...conditions]
    const tierValues = [...tier.values, ...values]
    if (cursor && !anchor) {
      const anchorWhere = [...tierConditions, 'type = ?', 'id = ?'].join(' AND ')
      anchor = db
        .prepare(`SELECT name_key FROM records r WHERE ${anchorWhere}`)
        .get(...tierValues, ...cursor)
      if (!anchor) {
        continue
      }
      tierConditions.push(`(${searchOrder}) > (?, ?, ?)`)
      tierValues.push(anchor.name_key, ...cursor)
    }
    const where = tierConditions.length > 0 ? `WHERE ${tierConditions.join(' AND ')}` : ''
    const candidate = tier.substring ? substringCandidate(db, query) : undefined
    const from = candidate
      ? 'record_name_search(?) AS c CROSS JOIN records r ON (r.type, r.id) = (c.record_type, c.record_id)'
      : 'records r'
    if (candidate) {
      tierValues.unshift(candidate)
    }
    const rows = statement(
      db,
      `
      WITH page AS MATERIALIZED (
        SELECT ${searchOrder} FROM ${from} ${where}
        ORDER BY ${candidate ? 'c.rowid' : searchOrder} LIMIT ?
      )
      SELECT r.type, r.id, r.name, r.summary, ${offsetNote}${includeEvidence ? ', r.source, r.locator' : ''}
      FROM page p JOIN records r ON (r.type, r.id) = (p.type, p.id)
      ORDER BY p.name_key, p.type, p.id
    `
    ).all(...tierValues, limit + 1 - page.length)
    page.push(...rows)
    if (page.length > limit) {
      break
    }
  }
  if (cursor && !anchor) {
    throw new Error('Invalid cursor for this catalog')
  }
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
    ...(last && page.length > limit ? { nextCursor: encodeCursor(scope, last.type, last.id) } : {}),
    ...context,
    ...(suggestions.length > 0 && { suggestions: { ...context.suggestions, records: suggestions } })
  }
}

function compactRecord(row: Row): CompactRecord {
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
  if (view === 'compact') {
    const row = statement(
      db,
      `SELECT r.type, r.id, r.name, r.summary, r.source, r.locator, ${offsetNote}
        FROM records r WHERE r.type = ? AND r.id = ?`
    ).get(type, id)
    return {
      record: row ? compactRecord(row) : null,
      ...lookupCoverage(db, { types: [type], coverage: args.coverage })
    }
  }
  if (view !== 'full') {
    throw new Error('view must be full or compact')
  }
  const row = db
    .prepare(`SELECT r.*, ${offsetNote} FROM records r WHERE r.type = ? AND r.id = ?`)
    .get(type, id)
  const record = row
    ? {
        ...compactRecord(row),
        ...(row.detail === null ? {} : { detail: parseObject(row, 'detail') })
      }
    : null
  if (row && record?.type === 'offset' && record.detail && record.summary) {
    if (record.summary.uncertainty !== undefined) {
      record.detail.uncertainty = record.summary.uncertainty
    }
    if (record.summary.availability === 'absent' && record.detail.declaredValue === undefined) {
      record.detail.declaredValue = parseObject(row, 'summary').value
    }
  }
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
    ...lookupCoverage(db, { types: [type], coverage: args.coverage ?? 'full' })
  }
}

const outgoing = 'l.from_type = $type AND l.from_id = $id'
const incoming = 'l.to_type = $type AND l.to_id = $id'

interface RelationshipFilters extends RecordKey {
  direction: Direction | 'both'
  relation: string | undefined
  endpoint: string
  endpointBindings: { $type: string; $id: string }
  isOutgoing: string
  bindings: Record<string, string>
}

function relationshipFilters(args: RelationshipArgs): RelationshipFilters {
  const type = normalizeType(args.type)
  const id = stringArg(args.id, 'id', 1024)
  const direction = args.direction ?? 'both'
  if (direction !== 'both' && direction !== 'outgoing' && direction !== 'incoming') {
    throw new Error('direction must be outgoing, incoming, or both')
  }
  const relation = args.relation === undefined ? undefined : stringArg(args.relation, 'relation')
  const isOutgoing =
    direction === 'outgoing' ? '1' : direction === 'incoming' ? '0' : `(${outgoing})`
  const endpoint =
    direction === 'both'
      ? `((${outgoing}) OR (${incoming}))`
      : direction === 'outgoing'
        ? outgoing
        : incoming
  const endpointBindings = { $type: type, $id: id }
  const bindings = {
    ...endpointBindings,
    ...(relation === undefined ? {} : { $relation: relation })
  }
  return {
    type,
    id,
    direction,
    relation,
    endpoint,
    endpointBindings,
    isOutgoing,
    bindings
  }
}

function relationshipRows(
  db: DatabaseSync,
  filters: RelationshipFilters,
  { allRelations = false, paginated = false } = {},
  existingVendor?: ReturnType<typeof derivedVendorSales>
): {
  sql: string
  bindings: Record<string, string>
  vendor?: ReturnType<typeof derivedVendorSales>
} {
  const { type, direction, relation } = filters
  const bindings = allRelations ? filters.endpointBindings : filters.bindings
  const endpoints =
    paginated && direction === 'both'
      ? [outgoing, `${incoming} AND NOT (${outgoing})`]
      : [filters.endpoint]
  const byRelation = allRelations || relation === undefined ? '' : ' AND l.relation = $relation'
  const afterCursor = paginated ? ' AND l.link_id >= $linkId' : ''
  const raw = endpoints
    .map(
      (endpoint) =>
        `SELECT l.*, '' AS sale_key FROM links l WHERE ${endpoint}${byRelation}${afterCursor}`
    )
    .join(' UNION ALL ')
  if (!allRelations && relation !== undefined && relation !== 'sells') {
    return { sql: raw, bindings }
  }
  if (
    (type === 'item' && direction !== 'outgoing') ||
    ((type === 'npc' || type === 'npc-spawn') && direction !== 'incoming')
  ) {
    const vendor = existingVendor ?? derivedVendorSales(db, type, filters.id)
    return {
      sql: `${raw} UNION ALL SELECT * FROM (${vendor.sql})`,
      bindings: { ...bindings, ...vendor.bindings },
      vendor
    }
  }
  return { sql: raw, bindings }
}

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
      db.prepare('SELECT 1 FROM records WHERE type = ? AND id = ?').get(type, id) !== undefined,
    relationshipStatus: relatedTypes.length ? 'known' : 'unknown',
    ...context,
    ...(suggestions.length > 0 && {
      suggestions: { ...context.suggestions, relation: suggestions }
    })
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
  const { type, id, direction, relation, isOutgoing } = filters
  const view = args.view ?? 'detail'
  if (view === 'summary') {
    if (args.limit !== undefined || args.cursor !== undefined) {
      throw new Error('Summary view does not accept limit or cursor')
    }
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
        args.coverage ?? 'compact',
        true,
        vendor
      )
    }
  }
  if (view !== 'detail') {
    throw new Error('view must be summary or detail')
  }
  const limit = pageSize(args.limit)
  const scope = cursorScope(['relationships', type, id, direction, relation])
  const position = args.cursor === undefined ? undefined : decodeCursor(args.cursor, scope, 1)[0]
  const anchor =
    position === undefined ? { $linkId: 1, $saleKey: '' } : saleCursorPosition(position)
  const { sql: matchedRows, bindings, vendor } = relationshipRows(db, filters, { paginated: true })
  const rows = db
    .prepare(`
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
  `)
    .all({ ...bindings, ...anchor, $limit: limit + (position === undefined ? 1 : 2) })
  if (position !== undefined) {
    const last = rows.shift()
    if (saleCursorValue(last?.link_id, last?.sale_key) !== position) {
      throw new Error('Invalid cursor for this catalog')
    }
  }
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
