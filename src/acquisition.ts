import { cursorId, parseObject, textColumn } from './query-primitives.ts'

import type { Row } from './query-primitives.ts'
import type { DatabaseSync } from 'node:sqlite'

export const createsItemFilter = "from_type = 'spell' AND relation = 'creates-item'"

export const directFilters = {
  vendor: "from_type = 'npc' AND relation = 'sells'",
  craft: "from_type = 'spell' AND relation IN ('creates-item', 'transforms-into-item')",
  quest: "from_type = 'quest' AND relation IN ('choice-reward', 'guaranteed-reward')"
}

export const sourceDomains = {
  loot: [
    'loot-entry',
    'loot-table',
    'npc',
    'game-object',
    'area',
    'spell',
    'mail-template',
    'game-object-spawn',
    'map-difficulty'
  ],
  vendor: [
    'npc',
    'vendor-stock',
    'npc-spawn',
    'item-extended-cost',
    'world-event',
    'event-vendor-stock'
  ],
  craft: ['spell'],
  quest: ['quest']
}

// Walk toward the owners, keeping each route through a shared reference table.
export function lootPaths(itemIdSql: '$id' | 'r.id'): string {
  return `
  WITH RECURSIVE paths AS (
    SELECT membership.from_id AS table_id, printf('%016x', membership.link_id) AS path_key,
      '|' || hex(membership.from_id) || '|' AS visited_tables,
      coalesce(json_extract(entry.summary, '$.groupId'), 0) AS entry_group, 1 AS leaf
    FROM links AS item INDEXED BY links_to
    CROSS JOIN links AS membership INDEXED BY links_to ON
      membership.to_type = 'loot-entry' AND membership.to_id = item.from_id AND
      membership.from_type = 'loot-table' AND membership.relation = 'loot-entry'
    CROSS JOIN records AS entry ON entry.type = 'loot-entry' AND entry.id = item.from_id
    WHERE item.to_type = 'item' AND item.to_id = ${itemIdSql} AND item.from_type = 'loot-entry' AND
      item.relation = 'loot-item'

    UNION ALL

    SELECT membership.from_id, paths.path_key || printf('%016x', membership.link_id),
      paths.visited_tables || hex(membership.from_id) || '|', 0, 0
    FROM paths
    CROSS JOIN links AS reference INDEXED BY links_to ON
      reference.to_type = 'loot-table' AND reference.to_id = paths.table_id AND
      reference.from_type = 'loot-entry' AND reference.relation = 'references-loot'
    CROSS JOIN links AS membership INDEXED BY links_to ON
      membership.to_type = 'loot-entry' AND membership.to_id = reference.from_id AND
      membership.from_type = 'loot-table' AND membership.relation = 'loot-entry'
    CROSS JOIN records AS entry ON entry.type = 'loot-entry' AND entry.id = reference.from_id
    WHERE instr(paths.visited_tables, '|' || hex(membership.from_id) || '|') = 0 AND (
      coalesce(json_extract(entry.summary, '$.groupId'), 0) = 0 OR
      (paths.leaf = 1 AND json_extract(entry.summary, '$.groupId') = paths.entry_group)
    )
  ), owners AS (
    SELECT paths.path_key, paths.table_id, owner.link_id AS owner_id,
      coalesce(difficulty.link_id, 0) AS difficulty_id
    FROM paths
    CROSS JOIN links AS owner INDEXED BY links_to ON
      owner.to_type = 'loot-table' AND owner.to_id = paths.table_id AND (
        (owner.relation = 'loot' AND owner.from_type IN ('npc', 'game-object', 'item', 'spell', 'mail-template')) OR
        (owner.from_type = 'npc' AND owner.relation IN ('pickpocket-loot', 'skinning-loot')) OR
        (owner.from_type = 'area' AND owner.relation = 'fishing-loot') OR
        (owner.from_type = 'item' AND owner.relation IN ('disenchants-into', 'milling-loot', 'prospecting-loot'))
      )
    LEFT JOIN links AS difficulty INDEXED BY links_to ON owner.from_type = 'npc' AND
      difficulty.to_type = 'npc' AND difficulty.to_id = owner.from_id AND
      difficulty.from_type = 'npc' AND difficulty.relation = 'difficulty-variant'
  )
  `
}

type VendorEndpoint = 'item' | 'npc' | 'npc-spawn'

const eventStock =
  "stock.from_type = 'event-vendor-stock' AND stock.relation = 'item' AND stock.to_type = 'item'"
const eventSpawn =
  "sold.from_type = 'event-vendor-stock' AND sold.relation = 'sold-at' AND sold.to_type = 'npc-spawn'"
const npcSpawn = "npc.from_type = 'npc' AND npc.relation = 'spawn' AND npc.to_type = 'npc-spawn'"

function eventVendorRows(
  endpoint: VendorEndpoint,
  id: '$id' | 'r.id',
  includeOffer = false
): string {
  const offer = includeOffer
    ? "LEFT JOIN records AS offer ON offer.type = 'event-vendor-stock' AND offer.id = stock.from_id"
    : ''
  const event = `
    CROSS JOIN links AS event INDEXED BY links_to ON event.to_type = 'event-vendor-stock' AND
      event.to_id = stock.from_id AND event.from_type = 'world-event' AND event.relation = 'vendor-stock'
  `
  if (endpoint === 'item') {
    return `
      FROM links AS stock INDEXED BY links_to
      CROSS JOIN links AS sold INDEXED BY links_from ON sold.from_id = stock.from_id AND ${eventSpawn}
      ${event}
      ${includeOffer ? `LEFT JOIN links AS npc INDEXED BY links_to ON npc.to_id = sold.to_id AND ${npcSpawn}` : ''}
      ${offer}
      WHERE stock.to_id = ${id} AND ${eventStock}
    `
  }
  const stock = `
    CROSS JOIN links AS stock INDEXED BY links_from ON stock.from_id = sold.from_id AND ${eventStock}
    ${event}
  `
  if (endpoint === 'npc') {
    return `
      FROM links AS npc INDEXED BY links_from
      CROSS JOIN links AS sold INDEXED BY links_to ON sold.to_id = npc.to_id AND ${eventSpawn}
      ${stock}
      ${offer}
      WHERE npc.from_id = ${id} AND ${npcSpawn}
    `
  }
  return `
    FROM links AS sold INDEXED BY links_to
    ${stock}
    ${offer}
    WHERE sold.to_id = ${id} AND ${eventSpawn} AND NOT EXISTS (
      SELECT 1 FROM links AS npc INDEXED BY links_to WHERE npc.to_id = sold.to_id AND ${npcSpawn}
    )
  `
}

// Inheritance can only transfer stock already sold directly; no graph walk is needed for search.
export const directVendorItemPredicate = `EXISTS (SELECT 1 FROM links WHERE to_type = 'item' AND to_id = r.id AND ${directFilters.vendor})`
export const vendorItemPredicate = `(${directVendorItemPredicate} OR EXISTS (SELECT 1 ${eventVendorRows('item', 'r.id')}))`

interface StockRoute {
  edge: Row
  rest: StockRoute | undefined
}

interface StockStep {
  fromId: string
  toId: string
  source: string
  locator: unknown
  stockId: unknown
}

interface VendorSales {
  sql: string
  bindings: Record<string, string>
  stockPath?(sellerId: string, ownerId: string): StockStep[]
}

function vendorStockRoutes(
  db: DatabaseSync,
  endpoint: 'item' | 'npc',
  id: string
): Pick<VendorSales, 'bindings' | 'stockPath'> {
  const incoming = endpoint === 'item'
  const roots = incoming
    ? db
        .prepare(`
          SELECT DISTINCT from_id FROM links INDEXED BY links_to
          WHERE to_type = 'item' AND to_id = ? AND ${directFilters.vendor}
        `)
        .all(id)
        .map((row) => textColumn(row, 'from_id'))
    : [id]
  if (!roots.length) {
    return { bindings: { $vendorRoutes: '[]' } }
  }
  const edges = db.prepare(`
    SELECT link_id, from_id, to_id, source, detail
    FROM links INDEXED BY ${incoming ? 'links_to' : 'links_from'}
    WHERE from_type = 'npc' AND to_type = 'npc' AND relation = 'shares-stock-with'
      AND ${incoming ? 'to_id' : 'from_id'} = ?
    ORDER BY link_id
  `)
  const adjacency = new Map<string, Row[]>()
  const routes = new Map<string, Map<string, StockRoute>>()
  const pairs: [sellerId: string, ownerId: string][] = []
  for (const root of roots) {
    const found = new Map<string, StockRoute>()
    let level = new Map<string, StockRoute | undefined>([[root, undefined]])
    while (level.size) {
      const next = new Map<string, StockRoute>()
      for (const [vertex, rest] of level) {
        let links = adjacency.get(vertex)
        if (!links) {
          links = edges.all(vertex)
          adjacency.set(vertex, links)
        }
        for (const edge of links) {
          const neighbor = textColumn(edge, incoming ? 'from_id' : 'to_id')
          if (neighbor === root || found.has(neighbor)) {
            continue
          }
          const previous = next.get(neighbor)
          // Forward BFS visits paths in link-ID order. In reverse, the newly
          // prepended edge decides ties, regardless of the order of the suffixes.
          if (previous && (!incoming || Number(previous.edge.link_id) < Number(edge.link_id))) {
            continue
          }
          next.set(neighbor, { edge, rest })
        }
      }
      for (const [neighbor, route] of next) {
        found.set(neighbor, route)
        pairs.push(incoming ? [neighbor, root] : [root, neighbor])
      }
      level = next
    }
    routes.set(root, found)
  }
  return {
    bindings: { $vendorRoutes: JSON.stringify(pairs) },
    stockPath(sellerId, ownerId): StockStep[] {
      const steps: StockStep[] = []
      let route = routes.get(incoming ? ownerId : sellerId)?.get(incoming ? sellerId : ownerId)
      let index = 0
      if (!incoming) {
        for (let cursor = route; cursor; cursor = cursor.rest) {
          index++
        }
      }
      for (; route; route = route.rest) {
        const { edge } = route
        const detail = edge.detail === null ? undefined : parseObject(edge, 'detail')
        steps[incoming ? index++ : --index] = {
          fromId: textColumn(edge, 'from_id'),
          toId: textColumn(edge, 'to_id'),
          source: textColumn(edge, 'source'),
          locator: detail?.locator ?? null,
          stockId: detail?.stockId ?? null
        }
      }
      return steps
    }
  }
}

function inheritedVendorSales(endpoint: 'item' | 'npc'): string {
  return `
    SELECT stock.link_id, 'npc' AS from_type, route.value ->> 0 AS from_id, 'sells' AS relation,
      stock.to_type, stock.to_id, stock.source,
      json_set(coalesce(stock.detail, '{}'), '$.stockOwnerId', route.value ->> 1) AS detail,
      'i:' || hex(route.value ->> 0) AS sale_key
    FROM json_each($vendorRoutes) AS route
    CROSS JOIN links AS stock INDEXED BY links_from ON stock.from_type = 'npc' AND
      stock.from_id = route.value ->> 1 AND stock.relation = 'sells' AND stock.to_type = 'item'
      ${endpoint === 'item' ? 'AND stock.to_id = $id' : ''}
  `
}

// Match the links column order, followed by a tie-breaker for multiple derived sales sharing a link ID.
export function derivedVendorSales(
  db: DatabaseSync,
  endpoint: VendorEndpoint,
  id: string
): VendorSales {
  const fromType = endpoint === 'item' ? "coalesce(npc.from_type, 'npc-spawn')" : `'${endpoint}'`
  const fromId =
    endpoint === 'item'
      ? 'coalesce(npc.from_id, sold.to_id)'
      : endpoint === 'npc'
        ? 'npc.from_id'
        : 'sold.to_id'
  const routes = endpoint === 'npc-spawn' ? { bindings: {} } : vendorStockRoutes(db, endpoint, id)
  const sql = `
    ${endpoint === 'npc-spawn' ? '' : `${inheritedVendorSales(endpoint)} UNION ALL`}
    SELECT DISTINCT stock.link_id, ${fromType} AS from_type, ${fromId} AS from_id, 'sells' AS relation,
      stock.to_type, stock.to_id, stock.source,
      json_object(
        'stockId', stock.from_id, 'eventId', event.from_id, 'spawnId', sold.to_id,
        'locator', json_extract(stock.detail, '$.locator'),
        'maxCount', json_extract(offer.detail, '$.maxcount'),
        'restockSeconds', json_extract(offer.detail, '$.incrtime'),
        'extendedCostId', json_extract(offer.detail, '$.ExtendedCost')
      ) AS detail,
      printf('e:%016x:%s:%s', event.link_id, hex(sold.to_id), hex(${fromId})) AS sale_key
    ${eventVendorRows(endpoint, '$id', true)}
  `
  return { sql, ...routes }
}

export function acquisitionDetail(
  row: Row,
  vendor?: VendorSales
): Record<string, unknown> | undefined {
  const detail = row.detail === null ? undefined : parseObject(row, 'detail')
  if (
    vendor?.stockPath &&
    typeof detail?.stockOwnerId === 'string' &&
    typeof row.sale_key === 'string' &&
    row.sale_key.startsWith('i:')
  ) {
    detail.stockPath = vendor.stockPath(textColumn(row, 'from_id'), detail.stockOwnerId)
  }
  return detail
}

export function saleCursorPosition(value: string): { $linkId: number; $saleKey: string } {
  const separator = value.indexOf(':')
  const rawId = separator === -1 ? value : value.slice(0, separator)
  const id = cursorId(rawId)
  const key = separator === -1 ? '' : value.slice(separator + 1)
  if (id === 0 || (separator >= 0 && key === '')) {
    throw new Error('Invalid cursor position')
  }
  return { $linkId: id, $saleKey: key }
}

export function saleCursorValue(linkId: unknown, saleKey: unknown): string {
  if (typeof linkId !== 'number' || typeof saleKey !== 'string') {
    return ''
  }
  return saleKey ? `${linkId}:${saleKey}` : String(linkId)
}
