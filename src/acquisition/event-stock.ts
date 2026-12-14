export type VendorEndpoint = 'item' | 'npc' | 'npc-spawn'

export const eventStock =
  "stock.from_type = 'event-vendor-stock' AND stock.relation = 'item' AND stock.to_type = 'item'"
const eventSpawn =
  "sold.from_type = 'event-vendor-stock' AND sold.relation = 'sold-at' AND sold.to_type = 'npc-spawn'"
const npcSpawn = "npc.from_type = 'npc' AND npc.relation = 'spawn' AND npc.to_type = 'npc-spawn'"

export function eventVendorRows(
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

export function eventSales(endpoint: VendorEndpoint): string {
  const fromType = endpoint === 'item' ? "coalesce(npc.from_type, 'npc-spawn')" : `'${endpoint}'`
  const fromId =
    endpoint === 'item'
      ? 'coalesce(npc.from_id, sold.to_id)'
      : endpoint === 'npc'
        ? 'npc.from_id'
        : 'sold.to_id'
  return `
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
