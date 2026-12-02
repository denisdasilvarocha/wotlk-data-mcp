import {
  acquisitionDetail,
  derivedVendorSales,
  directFilters,
  lootPaths,
  saleCursorPosition,
  saleCursorValue,
  sourceDomains
} from './acquisition.ts'
import { npcFacts } from './gameplay-location.ts'
import {
  cursorId,
  cursorScope,
  decodeCursor,
  encodeCursor,
  pageSize,
  parseObject,
  stringArg,
  textColumn
} from './query-primitives.ts'
import { coverage } from './query.ts'

import type { Row } from './query-primitives.ts'
import type { CoverageResult } from './query.ts'
import type { DatabaseSync, StatementSync } from 'node:sqlite'

interface PageArgs {
  id: string
  limit?: number
  cursor?: string
}

interface Evidence {
  source: string
  locator: string | null
}

interface Entity {
  type: string
  id: string
  name: string | null
  evidence: Evidence | null
}

const lootKinds: Readonly<Record<string, string>> = {
  creature_loot_template: 'creature-drop',
  disenchant_loot_template: 'disenchanting',
  fishing_loot_template: 'fishing',
  gameobject_loot_template: 'game-object-loot',
  item_loot_template: 'item-container',
  mail_loot_template: 'mail',
  milling_loot_template: 'milling',
  pickpocketing_loot_template: 'pickpocketing',
  prospecting_loot_template: 'prospecting',
  skinning_loot_template: 'skinning',
  spell_loot_template: 'spell-loot'
}

interface LootEntry extends Evidence {
  id: string
  tableId: string
  chance: number | null
  questRequired: boolean | null
  lootMode: number | null
  groupId: number | null
  minCount: number | null
  maxCount: number | null
  referenceId: string | null
}

const methods = ['loot', 'vendor', 'craft', 'quest'] as const
type Method = (typeof methods)[number]
type ItemSourcesArgs = PageArgs & { method?: Method | 'all' }
type EvidenceStatus = 'known' | 'unknown' | 'missing-entity'

interface DirectSource {
  method: Exclude<Method, 'loot'>
  kind: string
  relation: string
  owner: Entity
  ownerEvidence: Evidence
  detail: Record<string, unknown>
  event?: Entity
  location?: ReturnType<typeof sellerLocation>
  price?: VendorPrice
}

interface LootSource {
  method: 'loot'
  kind: string
  owner: Entity
  ownerEvidence: Evidence
  baseNpc?: Entity
  difficulty?: Evidence & { slot: number | null }
  objectSpawns?: ObjectSpawns
  path: LootEntry[]
}

interface TrainerSpell {
  spell: Entity
  rank: string | null
  rankNumber: number | null
  rankEvidence?: Evidence
  lesson: Evidence & {
    id: string
    trainerId: string
    castSpell: Entity
    requirements: Record<string, unknown>
  }
  learns?: Evidence
  assignment: Evidence
}

export interface ItemSourcesResult<Source = LootSource | DirectSource> {
  item: Entity
  status: EvidenceStatus
  sources: Source[]
  nextCursor?: string
  coverage: CoverageResult
}

export interface TrainerSpellsResult {
  npc: Entity
  status: EvidenceStatus
  spells: TrainerSpell[]
  nextCursor?: string
  coverage: CoverageResult
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function number(value: unknown): number | null {
  return typeof value === 'number' ? value : null
}

function entity(row: Row | undefined, type: string, id: string): Entity {
  return {
    type,
    id,
    name: row ? textColumn(row, 'name') : null,
    evidence: row
      ? { source: textColumn(row, 'source'), locator: textColumn(row, 'locator') }
      : null
  }
}

function evidenceStatus(subject: Entity, hasEvidence: boolean): EvidenceStatus {
  return subject.evidence === null ? 'missing-entity' : hasEvidence ? 'known' : 'unknown'
}

function linkEvidence(
  row: Row,
  fallback?: Evidence | null,
  detail = row.detail === null ? undefined : parseObject(row, 'detail')
): Evidence {
  const source = textColumn(row, 'source')
  const locator = text(detail?.locator)
  return { source, locator: locator ?? (fallback?.source === source ? fallback.locator : null) }
}

function requiredRow(statement: StatementSync, id: string | number): Row {
  const row = statement.get(id)
  if (!row) {
    throw new Error('Missing catalog record referenced by a query result')
  }
  return row
}

function lootRows(
  db: DatabaseSync,
  id: string,
  scope: string,
  cursor: string | undefined,
  take: number
): Row[] {
  const [path, owner, difficulty] =
    cursor === undefined ? ['', '0', '0'] : decodeCursor(cursor, scope, 3)
  if (cursor !== undefined && !/^(?:[0-9a-f]{16})+$/.test(path)) {
    throw new Error('Invalid cursor position')
  }
  const position = {
    $id: id,
    $path: path,
    $owner: cursorId(owner),
    $difficulty: cursorId(difficulty)
  }
  const cursorKey = '(path_key, owner_id, difficulty_id)'
  const cursorParams = '($path, $owner, $difficulty)'
  const rows = db
    .prepare(`${lootPaths('$id')}
      SELECT * FROM owners WHERE ${cursorKey} ${cursor === undefined ? '>' : '>='} ${cursorParams}
      ORDER BY path_key, owner_id, difficulty_id LIMIT $limit
    `)
    .all({ ...position, $limit: take + (cursor === undefined ? 0 : 1) })
  if (cursor !== undefined) {
    const anchor = rows.shift()
    if (
      anchor?.path_key !== path ||
      anchor.owner_id !== position.$owner ||
      anchor.difficulty_id !== position.$difficulty
    ) {
      throw new Error('Invalid cursor for this catalog')
    }
  }
  return rows
}

function directRows(
  db: DatabaseSync,
  id: string,
  method: Exclude<DirectSource['method'], 'vendor'>,
  scope: string,
  cursor: string | undefined,
  take: number
): Row[] {
  const anchor = cursor === undefined ? 0 : cursorId(decodeCursor(cursor, scope, 1)[0])
  const rows = db
    .prepare(`
    SELECT *, '' AS sale_key FROM links INDEXED BY links_to
    WHERE to_type = 'item' AND to_id = ? AND link_id ${cursor === undefined ? '>' : '>='} ?
      AND ${directFilters[method]}
    ORDER BY link_id LIMIT ?
  `)
    .all(id, anchor, take + (cursor === undefined ? 0 : 1))
  if (cursor !== undefined && rows.shift()?.link_id !== anchor) {
    throw new Error('Invalid cursor for this catalog')
  }
  return rows
}

function vendorRows(
  db: DatabaseSync,
  id: string,
  scope: string,
  cursor: string | undefined,
  take: number
): { rows: Row[]; vendor: ReturnType<typeof derivedVendorSales> } {
  const position = cursor === undefined ? undefined : decodeCursor(cursor, scope, 1)[0]
  const anchor =
    position === undefined ? { $linkId: 1, $saleKey: '' } : saleCursorPosition(position)
  const vendor = derivedVendorSales(db, 'item', id)
  const rows = db
    .prepare(`
      SELECT * FROM (
        SELECT *, '' AS sale_key FROM links INDEXED BY links_to
        WHERE to_type = 'item' AND to_id = $id AND link_id >= $linkId AND ${directFilters.vendor}
        UNION ALL SELECT * FROM (${vendor.sql})
      )
      WHERE (link_id, sale_key) >= ($linkId, $saleKey)
      ORDER BY link_id, sale_key LIMIT $limit
    `)
    .all({
      $id: id,
      ...anchor,
      ...vendor.bindings,
      $limit: take + (position === undefined ? 0 : 1)
    })
  if (position !== undefined) {
    const last = rows.shift()
    if (saleCursorValue(last?.link_id, last?.sale_key) !== position) {
      throw new Error('Invalid cursor for this catalog')
    }
  }
  return { rows, vendor }
}

function sellerLocation(
  db: DatabaseSync,
  owner: Pick<Entity, 'type' | 'id'>
): ReturnType<typeof npcFacts> {
  const facts = npcFacts(db, owner, 1)
  if (!facts) {
    return undefined
  }
  return {
    spawnCount: facts.spawnCount,
    spawnLimit: facts.spawnLimit,
    spawns: facts.spawns.map((spawn) => ({
      spawnId: spawn.spawnId,
      source: spawn.source,
      locator: spawn.locator,
      map: spawn.map,
      area: spawn.area,
      zone: spawn.zone,
      world: spawn.world,
      zoneMapStatus: spawn.zoneMapStatus,
      zoneMap: spawn.zoneMap,
      estimatedZoneMap: spawn.estimatedZoneMap,
      zoneMapInference: spawn.zoneMapInference,
      nearbyPointOfInterest: spawn.nearbyPointOfInterest
    }))
  }
}

type DifficultyRecord = Evidence & {
  id: string
  name: string
  maxPlayers: number | null
  message: string | null
}

interface ObjectSpawns {
  status: 'known' | 'no-recorded-spawn'
  truncated: boolean
  spawns: (Evidence & {
    id: string
    mapId: string | null
    spawnMask: number | null
    modes: { difficulty: number; records: DifficultyRecord[] }[]
  })[]
}

interface VendorPrice {
  extendedCostId: number | null
  extendedCost:
    | (Evidence & {
        id: string
        honorPoints: number | null
        arenaPoints: number | null
        requiredArenaRating: number | null
        arenaBracket: number | null
        itemPurchaseGroup: number | null
        items: (Pick<Entity, 'id' | 'name' | 'evidence'> & { count: number | null })[] | null
      })
    | null
  baseBuyPriceCopper: number | null
  moneyCopper: number | null
  buyCount: number | null
  flagsExtra: number | null
  requiredReputationFaction: number | null
  requiredReputationRank: number | null
}

function objectSpawns(
  db: DatabaseSync,
  ownerId: string,
  maps: Map<string, Map<number, DifficultyRecord[]>>
): ObjectSpawns {
  const limit = 4
  const rows = db
    .prepare(`
    SELECT l.to_id AS id, l.source, coalesce(s.locator,json_extract(l.detail,'$.locator')) AS locator,
      json_extract(s.summary,'$.map') AS map, json_extract(s.summary,'$.spawnMask') AS mask
    FROM links l LEFT JOIN records s ON s.type=l.to_type AND s.id=l.to_id
    WHERE l.from_type='game-object' AND l.from_id=? AND l.relation='spawn'
      AND l.to_type='game-object-spawn' ORDER BY l.link_id LIMIT ?
  `)
    .all(ownerId, limit + 1)
  return {
    status: rows.length ? 'known' : 'no-recorded-spawn',
    truncated: rows.length > limit,
    spawns: rows.slice(0, limit).map((row) => {
      const mapId = row.map === null ? null : String(row.map)
      const spawnMask = number(row.mask)
      let difficulties = mapId === null ? undefined : maps.get(mapId)
      if (mapId !== null && !difficulties) {
        difficulties = new Map()
        // Range-scan only the small DBC type, not all incoming links to a continent.
        for (const mode of db
          .prepare(`
          SELECT id,name,source,locator,json_extract(summary,'$.Difficulty') AS difficulty,
            json_extract(summary,'$.MaxPlayers') AS players,
            json_extract(detail,'$.Message_lang') AS message FROM records
          WHERE type='map-difficulty' AND json_extract(summary,'$.MapID')=?
          ORDER BY id
        `)
          .all(Number(mapId))) {
          const slot = number(mode.difficulty)
          if (slot === null) {
            continue
          }
          const matches = difficulties.get(slot) ?? []
          matches.push({
            id: textColumn(mode, 'id'),
            name: textColumn(mode, 'name'),
            source: textColumn(mode, 'source'),
            locator: textColumn(mode, 'locator'),
            maxPlayers: number(mode.players),
            message: text(mode.message)
          })
          difficulties.set(slot, matches)
        }
        maps.set(mapId, difficulties)
      }
      const modes = []
      for (let bits = spawnMask ?? 0, difficulty = 0; bits > 0; bits >>>= 1, difficulty++) {
        if ((bits & 1) !== 0) {
          modes.push({ difficulty, records: difficulties?.get(difficulty) ?? [] })
        }
      }
      return {
        id: textColumn(row, 'id'),
        source: textColumn(row, 'source'),
        locator: text(row.locator),
        mapId,
        spawnMask,
        modes
      }
    })
  }
}

function vendorPrice(
  record: StatementSync,
  item: Record<string, unknown>,
  extendedCostId: number | null
): VendorPrice {
  const baseBuyPriceCopper = number(item.BuyPrice)
  const flags = number(item.FlagsExtra)
  // TrinityCore ITEM_FLAG2_DONT_IGNORE_BUY_PRICE applies BuyPrice alongside ExtendedCost.
  const moneyCopper =
    extendedCostId === 0 || (flags !== null && (flags & 4) !== 0)
      ? baseBuyPriceCopper
      : extendedCostId !== null && flags !== null
        ? 0
        : null
  const cost = extendedCostId ? record.get('item-extended-cost', String(extendedCostId)) : undefined
  const data = cost?.detail ? parseObject(cost, 'detail') : undefined
  const counts = data?.ItemCount
  const extendedCost =
    cost && data
      ? {
          id: String(extendedCostId),
          source: textColumn(cost, 'source'),
          locator: textColumn(cost, 'locator'),
          honorPoints: number(data.HonorPoints),
          arenaPoints: number(data.ArenaPoints),
          requiredArenaRating: number(data.RequiredArenaRating),
          arenaBracket: number(data.ArenaBracket),
          itemPurchaseGroup: number(data.ItemPurchaseGroup),
          items: Array.isArray(data.ItemID)
            ? data.ItemID.flatMap((value, slot) => {
                if (typeof value !== 'number' || value <= 0) {
                  return []
                }
                const id = String(value)
                const token = entity(record.get('item', id), 'item', id)
                return [
                  {
                    id,
                    name: token.name,
                    evidence: token.evidence,
                    count: Array.isArray(counts) ? number(counts[slot]) : null
                  }
                ]
              })
            : null
        }
      : null
  return {
    extendedCostId,
    extendedCost,
    baseBuyPriceCopper,
    moneyCopper,
    buyCount: number(item.BuyCount),
    flagsExtra: flags,
    requiredReputationFaction: number(item.RequiredReputationFaction),
    requiredReputationRank: number(item.RequiredReputationRank)
  }
}

export function itemSources(
  db: DatabaseSync,
  args: PageArgs & { method?: 'loot' }
): ItemSourcesResult<LootSource>
export function itemSources(db: DatabaseSync, args: ItemSourcesArgs): ItemSourcesResult
export function itemSources(db: DatabaseSync, args: ItemSourcesArgs): ItemSourcesResult {
  const id = stringArg(args.id, 'id', 1024)
  const limit = pageSize(args.limit)
  const selected = args.method ?? 'loot'
  if (selected !== 'all' && !methods.includes(selected)) {
    throw new Error('Invalid acquisition method')
  }
  const requested = selected === 'all' ? methods : [selected]
  const allScope = selected === 'all' ? cursorScope(['item-sources', id, 'all']) : undefined
  let start = 0
  let { cursor } = args
  if (allScope !== undefined && cursor !== undefined) {
    const [method, innerCursor] = decodeCursor(cursor, allScope, 2)
    start = requested.findIndex((candidate) => candidate === method)
    if (start < 0) {
      throw new Error('Invalid cursor position')
    }
    cursor = innerCursor
  }

  const page: { method: Method; row: Row; scope: string }[] = []
  let nextCursor: string | undefined
  let vendor: ReturnType<typeof derivedVendorSales> | undefined
  for (const method of requested.slice(start)) {
    // Keep the original loot cursor format valid for both implicit and explicit loot lookups.
    const scope = cursorScope(
      method === 'loot' ? ['item-sources', id] : ['item-sources', id, method]
    )
    const take = limit - page.length + 1
    let rows: Row[]
    if (method === 'loot') {
      rows = lootRows(db, id, scope, cursor, take)
    } else if (method === 'vendor') {
      ;({ rows, vendor } = vendorRows(db, id, scope, cursor, take))
    } else {
      rows = directRows(db, id, method, scope, cursor, take)
    }
    cursor = undefined
    for (const row of rows) {
      if (page.length === limit) {
        const last = page[limit - 1]
        const inner =
          last.method === 'loot'
            ? encodeCursor(
                last.scope,
                textColumn(last.row, 'path_key'),
                String(last.row.owner_id),
                String(last.row.difficulty_id)
              )
            : encodeCursor(last.scope, saleCursorValue(last.row.link_id, last.row.sale_key))
        nextCursor = allScope === undefined ? inner : encodeCursor(allScope, last.method, inner)
        break
      }
      page.push({ method, row, scope })
    }
    if (nextCursor !== undefined) {
      break
    }
  }

  const record = db.prepare('SELECT name, source, locator FROM records WHERE type = ? AND id = ?')
  const link = db.prepare('SELECT * FROM links WHERE link_id = ?')
  const pathEntry = db.prepare(`
    SELECT membership.from_id AS table_id, entry.id, entry.summary, entry.source, entry.locator
    FROM links AS membership JOIN records AS entry ON entry.type = 'loot-entry' AND entry.id = membership.to_id
    WHERE membership.link_id = ?
  `)
  const cachedEntries = new Map<string, LootEntry>()
  const locations = new Map<string, ReturnType<typeof sellerLocation>>()
  const maps = new Map<string, Map<number, DifficultyRecord[]>>()
  const spawnEvidence = new Map<string, ObjectSpawns>()
  const prices = new Map<number | null, VendorPrice>()
  const priceRecord = page.some(({ method }) => method === 'vendor')
    ? db.prepare('SELECT name, source, locator, detail FROM records WHERE type = ? AND id = ?')
    : undefined
  const itemPriceRow = priceRecord?.get('item', id)
  const itemPrice = itemPriceRow?.detail ? parseObject(itemPriceRow, 'detail') : {}
  const sources = page.map(({ method, row }): LootSource | DirectSource => {
    if (method !== 'loot') {
      const type = textColumn(row, 'from_type')
      const ownerId = textColumn(row, 'from_id')
      const owner = entity(record.get(type, ownerId), type, ownerId)
      const relation = textColumn(row, 'relation')
      const detail = acquisitionDetail(row, vendor) ?? {}
      const source: DirectSource = {
        method,
        kind: method,
        relation,
        owner,
        ownerEvidence: linkEvidence(row, owner.evidence, detail),
        detail
      }
      if (method === 'vendor') {
        const eventId = text(detail.eventId)
        const spawnId = text(detail.spawnId)
        if (eventId !== null) {
          source.event = entity(record.get('world-event', eventId), 'world-event', eventId)
          source.kind = 'event-vendor'
        }
        if (priceRecord) {
          const costId = number(detail.extendedCostId)
          let price = prices.get(costId)
          if (!price) {
            price = vendorPrice(priceRecord, itemPrice, costId)
            prices.set(costId, price)
          }
          source.price = price
        }
        const place = spawnId === null ? owner : { type: 'npc-spawn', id: spawnId }
        const key = `${place.type}:${place.id}`
        let location = locations.get(key)
        if (!location) {
          location = sellerLocation(db, place)
          locations.set(key, location)
        }
        source.location = location
      }
      return source
    }
    const tableId = textColumn(row, 'table_id')
    const table = tableId.slice(0, tableId.indexOf(':'))
    const ownerLink = requiredRow(link, Number(row.owner_id))
    const ownerType = textColumn(ownerLink, 'from_type')
    const ownerId = textColumn(ownerLink, 'from_id')
    const source: LootSource = {
      method,
      kind: lootKinds[table] ?? textColumn(ownerLink, 'relation'),
      owner: entity(record.get(ownerType, ownerId), ownerType, ownerId),
      ownerEvidence: linkEvidence(ownerLink),
      path: []
    }
    if (ownerType === 'game-object') {
      let spawns = spawnEvidence.get(ownerId)
      if (!spawns) {
        spawns = objectSpawns(db, ownerId, maps)
        spawnEvidence.set(ownerId, spawns)
      }
      source.objectSpawns = spawns
    }
    const key = textColumn(row, 'path_key')
    for (let offset = key.length; offset > 0; offset -= 16) {
      const step = key.slice(offset - 16, offset)
      let entry = cachedEntries.get(step)
      if (!entry) {
        const match = requiredRow(pathEntry, Number.parseInt(step, 16))
        const rules = match.summary === null ? {} : parseObject(match, 'summary')
        const questRequired = number(rules.questRequired)
        entry = {
          id: textColumn(match, 'id'),
          tableId: textColumn(match, 'table_id'),
          source: textColumn(match, 'source'),
          locator: textColumn(match, 'locator'),
          chance: number(rules.chance),
          questRequired: questRequired === null ? null : questRequired !== 0,
          lootMode: number(rules.lootMode),
          groupId: number(rules.groupId),
          minCount: number(rules.minCount),
          maxCount: number(rules.maxCount),
          referenceId:
            typeof rules.reference === 'number' ? String(rules.reference) : text(rules.reference)
        }
        cachedEntries.set(step, entry)
      }
      source.path.push(entry)
    }
    if (row.difficulty_id !== 0) {
      const variant = requiredRow(link, Number(row.difficulty_id))
      const baseId = textColumn(variant, 'from_id')
      source.baseNpc = entity(record.get('npc', baseId), 'npc', baseId)
      source.difficulty = {
        ...linkEvidence(variant),
        slot: variant.detail === null ? null : number(parseObject(variant, 'detail').difficulty)
      }
    }
    return source
  })
  const item = entity(record.get('item', id), 'item', id)
  return {
    item,
    status: evidenceStatus(item, sources.length > 0),
    sources,
    ...(nextCursor === undefined ? {} : { nextCursor }),
    coverage: coverage(db, {
      types: ['item', ...requested.flatMap((method) => sourceDomains[method])]
    })
  }
}

const trainerLessons = `
  WITH lessons AS (
    SELECT assignment.link_id AS assignment_id, assignment.to_id AS trainer_id,
      taught.link_id AS taught_id, taught.to_id AS lesson_id,
      cast_link.to_id AS cast_id, learn.link_id AS learn_id,
      coalesce(learn.to_id, cast_link.to_id) AS spell_id,
      coalesce(spell.name_key, '') AS name_key,
      json_extract(spell.summary, '$.NameSubtext_lang') AS subtext,
      cast_spell.name_key AS cast_name_key,
      (SELECT rank.link_id FROM links AS rank INDEXED BY links_to
        WHERE rank.to_type = 'spell' AND rank.to_id = coalesce(learn.to_id, cast_link.to_id) AND
          rank.from_type = 'spell' AND rank.relation = 'rank' ORDER BY rank.link_id LIMIT 1) AS rank_id
    FROM links AS assignment INDEXED BY links_from
    CROSS JOIN links AS taught INDEXED BY links_from ON
      taught.from_type = 'trainer' AND taught.from_id = assignment.to_id AND
      taught.relation = 'teaches' AND taught.to_type = 'trainer-spell'
    CROSS JOIN links AS cast_link INDEXED BY links_from ON
      cast_link.from_type = 'trainer-spell' AND cast_link.from_id = taught.to_id AND
      cast_link.relation = 'spell' AND cast_link.to_type = 'spell'
    LEFT JOIN links AS learn INDEXED BY links_from ON
      learn.from_type = 'spell' AND learn.from_id = cast_link.to_id AND
      learn.relation = 'learns-spell' AND learn.to_type = 'spell' AND
      json_extract(learn.detail, '$.effect') = 36 AND
      NOT EXISTS (SELECT 1 FROM links AS earlier INDEXED BY links_from
        WHERE earlier.from_type = 'spell' AND earlier.from_id = cast_link.to_id AND
          earlier.relation = 'learns-spell' AND earlier.to_type = 'spell' AND
          json_extract(earlier.detail, '$.effect') = 36 AND
          earlier.to_id = learn.to_id AND earlier.link_id < learn.link_id)
    LEFT JOIN records AS spell ON spell.type = 'spell' AND spell.id = coalesce(learn.to_id, cast_link.to_id)
    LEFT JOIN records AS cast_spell ON cast_spell.type = 'spell' AND cast_spell.id = cast_link.to_id
    WHERE assignment.from_type = 'npc' AND assignment.from_id = $id AND
      assignment.relation = 'trainer' AND assignment.to_type = 'trainer'
  ), filtered AS (
    SELECT * FROM lessons WHERE $query = '' OR spell_id = $query OR cast_id = $query OR
      instr(name_key, $query) > 0 OR instr(cast_name_key, $query) > 0 OR
      instr(name_key || ' ' || lower(subtext), $query) > 0
  )
`

export function trainerSpells(
  db: DatabaseSync,
  args: PageArgs & { query?: string }
): TrainerSpellsResult {
  const id = stringArg(args.id, 'id', 1024)
  const query =
    args.query === undefined || args.query === ''
      ? ''
      : stringArg(args.query, 'query').trim().toLowerCase()
  const limit = pageSize(args.limit)
  const scope = cursorScope(['trainer-spells', id, query])
  const [assignment, lesson, spell] =
    args.cursor === undefined ? ['0', '', ''] : decodeCursor(args.cursor, scope, 3)
  const position = {
    $id: id,
    $query: query,
    $assignment: cursorId(assignment),
    $lesson: lesson,
    $spell: spell
  }
  const cursorKey = '(assignment_id, lesson_id, spell_id)'
  const cursorParams = '($assignment, $lesson, $spell)'
  const rows = db
    .prepare(`${trainerLessons}
      SELECT * FROM filtered WHERE ${cursorKey} ${args.cursor === undefined ? '>' : '>='} ${cursorParams}
      ORDER BY assignment_id, lesson_id, spell_id LIMIT $limit
    `)
    .all({ ...position, $limit: limit + (args.cursor === undefined ? 1 : 2) })
  if (args.cursor !== undefined) {
    const anchor = rows.shift()
    if (
      anchor?.assignment_id !== position.$assignment ||
      anchor.lesson_id !== lesson ||
      anchor.spell_id !== spell
    ) {
      throw new Error('Invalid cursor for this catalog')
    }
  }

  const record = db.prepare(
    'SELECT name, source, locator, detail FROM records WHERE type = ? AND id = ?'
  )
  const link = db.prepare('SELECT * FROM links WHERE link_id = ?')
  const spells = rows.slice(0, limit).map((row): TrainerSpell => {
    const spellId = textColumn(row, 'spell_id')
    const castId = textColumn(row, 'cast_id')
    const lessonId = textColumn(row, 'lesson_id')
    const lessonRow = record.get('trainer-spell', lessonId)
    const lessonEvidence = lessonRow
      ? { source: textColumn(lessonRow, 'source'), locator: textColumn(lessonRow, 'locator') }
      : linkEvidence(requiredRow(link, Number(row.taught_id)))
    const castSpell = entity(record.get('spell', castId), 'spell', castId)
    const rank = row.rank_id === null ? undefined : requiredRow(link, Number(row.rank_id))
    const learns = row.learn_id === null ? undefined : requiredRow(link, Number(row.learn_id))
    const assignmentLink = requiredRow(link, Number(row.assignment_id))
    const result: TrainerSpell = {
      spell:
        spellId === castId ? castSpell : entity(record.get('spell', spellId), 'spell', spellId),
      rank: text(row.subtext),
      rankNumber: rank?.detail ? number(parseObject(rank, 'detail').rank) : null,
      lesson: {
        id: lessonId,
        trainerId: textColumn(row, 'trainer_id'),
        castSpell,
        ...lessonEvidence,
        requirements: lessonRow?.detail ? parseObject(lessonRow, 'detail') : {}
      },
      assignment: linkEvidence(assignmentLink)
    }
    if (rank) {
      result.rankEvidence = linkEvidence(rank)
    }
    if (learns) {
      result.learns = linkEvidence(learns, castSpell.evidence)
    }
    return result
  })
  const last = rows[limit - 1]
  const npc = entity(record.get('npc', id), 'npc', id)
  return {
    npc,
    status: evidenceStatus(npc, spells.length > 0),
    spells,
    ...(rows.length > limit
      ? {
          nextCursor: encodeCursor(
            scope,
            String(last.assignment_id),
            textColumn(last, 'lesson_id'),
            textColumn(last, 'spell_id')
          )
        }
      : {}),
    coverage: coverage(db, { types: ['npc', 'trainer', 'trainer-spell', 'spell'] })
  }
}
