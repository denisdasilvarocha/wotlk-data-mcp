import { eventSales, eventStock, eventVendorRows } from './acquisition/event-stock.ts'
import { inheritedSales } from './acquisition/stock-routes.ts'
import { cursorId, parseObject, textColumn } from './query-primitives.ts'
import { statement } from './statements.ts'

import type { VendorEndpoint } from './acquisition/event-stock.ts'
import type { VendorSales } from './acquisition/stock-routes.ts'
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

export { lootPaths } from './acquisition/loot.ts'

export const directVendorItemPredicate = `EXISTS (SELECT 1 FROM links WHERE to_type = 'item' AND to_id = r.id AND ${directFilters.vendor})`
export const vendorItemPredicate = `(${directVendorItemPredicate} OR EXISTS (SELECT 1 ${eventVendorRows('item', 'r.id')}))`

function itemStock(db: DatabaseSync, id: string): { owners: string[]; events: boolean } {
  const rows = statement(
    db,
    `
    SELECT DISTINCT stock.from_type, stock.from_id FROM links AS stock INDEXED BY links_to
    WHERE stock.to_type = 'item' AND stock.to_id = ?
      AND ((${directFilters.vendor}) OR (${eventStock}))
  `
  ).all(id)
  const owners = rows
    .filter((row) => row.from_type === 'npc')
    .map((row) => textColumn(row, 'from_id'))
  return { owners, events: owners.length < rows.length }
}

export function derivedVendorSales(
  db: DatabaseSync,
  endpoint: VendorEndpoint,
  id: string
): VendorSales & { direct: boolean } {
  const { owners, events } =
    endpoint === 'item' ? itemStock(db, id) : { owners: [id], events: true }
  const inherited =
    endpoint !== 'npc-spawn' && owners.length ? inheritedSales(db, endpoint, owners) : undefined
  const sales = [inherited?.sql, events ? eventSales(endpoint) : undefined]
  return {
    direct: owners.length > 0,
    bindings: inherited?.bindings ?? {},
    stockPath: inherited?.stockPath,
    sql: sales.filter(Boolean).join(' UNION ALL ')
  }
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

export function validateSaleCursor(rows: Row[], position?: string): void {
  if (position !== undefined) {
    const last = rows.shift()
    if (saleCursorValue(last?.link_id, last?.sale_key) !== position) {
      throw new Error('Invalid cursor for this catalog')
    }
  }
}
