import { parseObject, textColumn } from '../query-primitives.ts'
import { statement } from '../statements.ts'

import type { Row } from '../query-primitives.ts'
import type { DatabaseSync } from 'node:sqlite'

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

export interface VendorSales {
  sql: string
  bindings: Record<string, string>
  stockPath?(this: void, sellerId: string, ownerId: string): StockStep[]
}

export function inheritedSales(
  db: DatabaseSync,
  endpoint: 'item' | 'npc',
  roots: string[]
): VendorSales | undefined {
  const incoming = endpoint === 'item'
  const edges = statement(
    db,
    `
    SELECT link_id, from_id, to_id, source, detail
    FROM links INDEXED BY ${incoming ? 'links_to' : 'links_from'}
    WHERE from_type = 'npc' AND to_type = 'npc' AND relation = 'shares-stock-with'
      AND ${incoming ? 'to_id' : 'from_id'} = ?
    ORDER BY link_id
  `
  )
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
  if (!pairs.length) {
    return undefined
  }
  return {
    sql: inheritedVendorSales(endpoint),
    bindings: { $vendorRoutes: JSON.stringify(pairs) },
    stockPath(sellerId, ownerId): StockStep[] {
      const steps: StockStep[] = []
      let route = routes.get(incoming ? ownerId : sellerId)?.get(incoming ? sellerId : ownerId)
      for (; route; route = route.rest) {
        const { edge } = route
        const detail = edge.detail === null ? undefined : parseObject(edge, 'detail')
        steps.push({
          fromId: textColumn(edge, 'from_id'),
          toId: textColumn(edge, 'to_id'),
          source: textColumn(edge, 'source'),
          locator: detail?.locator ?? null,
          stockId: detail?.stockId ?? null
        })
      }
      return incoming ? steps : steps.toReversed()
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
