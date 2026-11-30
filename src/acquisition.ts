export const directFilters = {
  vendor: "from_type = 'npc' AND relation = 'sells'",
  craft: "from_type = 'spell' AND relation = 'creates-item'",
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

function inheritedVendorSales(endpoint: 'item' | 'npc'): string {
  const incoming = endpoint === 'item'
  const step = `printf('"%016d"', edge.link_id)`
  // Keep the shortest route per seller and stock owner, breaking ties by the sequence of edge IDs.
  // Walking the same graph in either direction produces the same evidence and cursor key.
  return `
    WITH RECURSIVE vendor_paths(seller_id, owner_id, depth, steps, visited) AS (
      ${
        incoming
          ? `SELECT DISTINCT stock.from_id, stock.from_id, 0, '', '|' || hex(stock.from_id) || '|'
          FROM links AS stock INDEXED BY links_to WHERE stock.to_type = 'item' AND stock.to_id = $id
            AND stock.from_type = 'npc' AND stock.relation = 'sells'`
          : `SELECT $id, $id, 0, '', '|' || hex($id) || '|'`
      }
      UNION ALL
      SELECT ${incoming ? 'edge.from_id, path.owner_id' : 'path.seller_id, edge.to_id'},
        path.depth + 1,
        ${
          incoming
            ? `${step} || CASE WHEN path.depth = 0 THEN '' ELSE ',' || path.steps END`
            : `CASE WHEN path.depth = 0 THEN '' ELSE path.steps || ',' END || ${step}`
        },
        path.visited || hex(${incoming ? 'edge.from_id' : 'edge.to_id'}) || '|'
      FROM vendor_paths AS path
      CROSS JOIN links AS edge INDEXED BY ${incoming ? 'links_to' : 'links_from'} ON
        ${incoming ? 'edge.to_id = path.seller_id' : 'edge.from_id = path.owner_id'} AND
        edge.from_type = 'npc' AND edge.to_type = 'npc' AND edge.relation = 'shares-stock-with'
      WHERE instr(path.visited, '|' || hex(${incoming ? 'edge.from_id' : 'edge.to_id'}) || '|') = 0
    ), vendor_routes AS (
      SELECT seller_id, owner_id, steps, row_number() OVER (
        PARTITION BY seller_id, owner_id ORDER BY depth, steps
      ) AS rank
      FROM vendor_paths WHERE depth > 0
    )
    SELECT stock.link_id, 'npc' AS from_type, route.seller_id AS from_id, 'sells' AS relation,
      stock.to_type, stock.to_id, stock.source,
      json_set(coalesce(stock.detail, '{}'), '$.stockOwnerId', route.owner_id, '$.stockPath',
        json((SELECT json_group_array(json_object(
          'fromId', edge.from_id, 'toId', edge.to_id, 'source', edge.source,
          'locator', json_extract(edge.detail, '$.locator'),
          'stockId', json_extract(edge.detail, '$.stockId')
        ) ORDER BY step.key)
        FROM json_each('[' || route.steps || ']') AS step
        CROSS JOIN links AS edge ON edge.link_id = CAST(step.value AS INTEGER)))
      ) AS detail,
      'i:' || hex(route.seller_id) AS sale_key
    FROM vendor_routes AS route
    CROSS JOIN links AS stock INDEXED BY links_from ON stock.from_type = 'npc' AND
      stock.from_id = route.owner_id AND stock.relation = 'sells' AND stock.to_type = 'item'
      ${incoming ? 'AND stock.to_id = $id' : ''}
    WHERE route.rank = 1
  `
}

// Match the links column order, followed by a tie-breaker for multiple derived sales sharing a link ID.
export function derivedVendorSales(endpoint: VendorEndpoint): string {
  const fromType = endpoint === 'item' ? "coalesce(npc.from_type, 'npc-spawn')" : `'${endpoint}'`
  const fromId =
    endpoint === 'item'
      ? 'coalesce(npc.from_id, sold.to_id)'
      : endpoint === 'npc'
        ? 'npc.from_id'
        : 'sold.to_id'
  return `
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
}

export function saleCursorPosition(value: string): { $linkId: number; $saleKey: string } {
  const separator = value.indexOf(':')
  const rawId = separator === -1 ? value : value.slice(0, separator)
  const id = Number(rawId)
  const key = separator === -1 ? '' : value.slice(separator + 1)
  if (
    !Number.isSafeInteger(id) ||
    id < 1 ||
    String(id) !== rawId ||
    (separator >= 0 && key === '')
  ) {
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
