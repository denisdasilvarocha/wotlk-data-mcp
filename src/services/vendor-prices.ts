import { parseObject, textColumn } from '../query-primitives.ts'
import { statement } from '../statements.ts'
import { entity, number } from './evidence.ts'

import type { Entity, Evidence } from './evidence.ts'
import type { DatabaseSync, StatementSync } from 'node:sqlite'

export interface VendorPrice {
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

export function vendorPrices(db: DatabaseSync, id: string): (costId: number | null) => VendorPrice {
  const prices = new Map<number | null, VendorPrice>()
  const record = statement(
    db,
    'SELECT source, locator, detail FROM records WHERE type = ? AND id = ?'
  )
  const item = record.get('item', id)
  const detail = item?.detail ? parseObject(item, 'detail') : {}
  return function price(costId): VendorPrice {
    let value = prices.get(costId)
    if (!value) {
      value = vendorPrice(db, record, detail, costId)
      prices.set(costId, value)
    }
    return value
  }
}

function vendorPrice(
  db: DatabaseSync,
  record: StatementSync,
  item: Record<string, unknown>,
  extendedCostId: number | null
): VendorPrice {
  const baseBuyPriceCopper = number(item.BuyPrice)
  const flags = number(item.FlagsExtra)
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
                const token = entity(db, 'item', id)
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
