import {
  acquisitionDetail,
  derivedVendorSales,
  directFilters,
  saleCursorPosition,
  validateSaleCursor
} from '../acquisition.ts'
import { npcFacts } from '../gameplay-location.ts'
import { cursorId, decodeCursor, textColumn } from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { entity, linkEvidence, number, text } from './evidence.ts'
import { vendorPrices } from './vendor-prices.ts'

import type { Row } from '../query-primitives.ts'
import type { Entity, Evidence } from './evidence.ts'
import type { VendorPrice } from './vendor-prices.ts'
import type { DatabaseSync } from 'node:sqlite'

export interface DirectSource {
  method: keyof typeof directFilters
  kind: string
  relation: string
  owner: Entity
  ownerEvidence: Evidence
  detail: Record<string, unknown>
  event?: Entity
  location?: ReturnType<typeof sellerLocation>
  price?: VendorPrice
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

type Vendor = ReturnType<typeof derivedVendorSales>

export function directRows(
  db: DatabaseSync,
  id: string,
  method: DirectSource['method'],
  scope: string,
  cursor: string | undefined,
  take: number
): { rows: Row[]; vendor?: Vendor } {
  const position = cursor === undefined ? undefined : decodeCursor(cursor, scope, 1)[0]
  const anchor =
    method === 'vendor' && position !== undefined
      ? saleCursorPosition(position)
      : { $linkId: position === undefined ? 1 : cursorId(position), $saleKey: '' }
  const vendor = method === 'vendor' ? derivedVendorSales(db, 'item', id) : undefined
  if (vendor && !vendor.direct && !vendor.sql) {
    validateSaleCursor([], position)
    return { rows: [], vendor }
  }
  const raw = `SELECT *, '' AS sale_key FROM links INDEXED BY links_to
    WHERE to_type = 'item' AND to_id = $id AND link_id >= $linkId AND ${directFilters[method]}`
  const sales = [vendor?.direct !== false && raw, vendor?.sql].filter(Boolean).join(' UNION ALL ')
  const rows = statement(
    db,
    `
      SELECT * FROM (${sales})
      WHERE (link_id, sale_key) >= ($linkId, $saleKey)
      ORDER BY link_id, sale_key LIMIT $limit
    `
  ).all({
    $id: id,
    ...anchor,
    ...vendor?.bindings,
    $limit: take + (position === undefined ? 0 : 1)
  })
  validateSaleCursor(rows, position)
  return { rows, vendor }
}

export function directSources(
  db: DatabaseSync,
  id: string,
  method: DirectSource['method'],
  rows: Row[],
  includeLocations: boolean,
  vendor?: Vendor
): DirectSource[] {
  const prices = method === 'vendor' ? vendorPrices(db, id) : undefined
  const locations = new Map<string, ReturnType<typeof sellerLocation>>()
  return rows.map((row) => {
    const type = textColumn(row, 'from_type')
    const ownerId = textColumn(row, 'from_id')
    const owner = entity(db, type, ownerId)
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
    if (!prices) {
      return source
    }
    const eventId = text(detail.eventId)
    if (eventId !== null) {
      source.event = entity(db, 'world-event', eventId)
      source.kind = 'event-vendor'
    }
    source.price = prices(number(detail.extendedCostId))
    if (includeLocations) {
      const spawnId = text(detail.spawnId)
      const place = spawnId === null ? owner : { type: 'npc-spawn', id: spawnId }
      const key = `${place.type}:${place.id}`
      if (!locations.has(key)) {
        locations.set(key, sellerLocation(db, place))
      }
      source.location = locations.get(key)
    }
    return source
  })
}
