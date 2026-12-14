import { finite, optionalText } from '../shared/values.ts'
import { statement } from '../statements.ts'

import type { CatalogRecord } from '../catalog-types.ts'
import type { RewardStatus } from '../rewards.ts'
import type { DatabaseSync } from 'node:sqlite'

const inventorySlots: Record<number, string> = {
  1: 'head',
  2: 'neck',
  3: 'shoulders',
  4: 'shirt',
  5: 'chest',
  6: 'waist',
  7: 'legs',
  8: 'feet',
  9: 'wrists',
  10: 'hands',
  11: 'finger',
  12: 'trinket',
  13: 'weapon',
  14: 'weapon',
  15: 'ranged',
  16: 'back',
  17: 'weapon',
  18: 'bag',
  19: 'tabard',
  20: 'chest',
  21: 'weapon',
  22: 'weapon',
  23: 'weapon',
  25: 'ranged',
  26: 'ranged',
  28: 'ranged'
}
const mainHandTypes = new Set([13, 21])
const offHandTypes = new Set([13, 14, 22, 23])

interface SetMember {
  itemId: string
  name?: string
  inventoryType?: number
  inventorySource?: string
}

interface SetSlot {
  slot: string
  capacity: number
  members: SetMember[]
}

interface SetBonus {
  spellId: string
  spellName?: string
  requiredPieces?: number
}

interface ItemSet {
  status: RewardStatus
  source: string
  listedItemCount?: number
  wearableSlotCount?: number
  knownWearableSlotCount?: number
  unresolvedMembers: SetMember[]
  slotGroups: SetSlot[]
  bonuses: SetBonus[]
}

function wearableCapacity(slot: string, members: SetMember[]): number {
  if (slot === 'weapon') {
    const pair = members.some(
      (main) =>
        mainHandTypes.has(main.inventoryType ?? 0) &&
        members.some((off) => off !== main && offHandTypes.has(off.inventoryType ?? 0))
    )
    return pair ? 2 : 1
  }
  if (slot === 'finger' || slot === 'trinket') {
    return Math.min(members.length, 2)
  }
  if (slot === 'bag') {
    return Math.min(members.length, 4)
  }
  return 1
}

export function itemSet(db: DatabaseSync, record: CatalogRecord): ItemSet {
  const listed = record.detail?.ItemID
  const listedItems = Array.isArray(listed) ? JSON.stringify(listed) : null
  const memberRows = statement(
    db,
    `
      WITH members(item_id, position) AS (
        SELECT CAST(value AS TEXT), key FROM json_each(?) WHERE type = 'integer' AND value > 0
        UNION ALL
        SELECT l.to_id, l.link_id FROM links AS l
        WHERE ? IS NULL AND l.from_type = 'item-set' AND l.from_id = ?
          AND l.relation = 'member-item' AND l.to_type = 'item'
      )
      SELECT m.item_id, i.name,
        coalesce(json_extract(i.summary, '$.inventoryType'), json_extract(i.detail, '$.InventoryType'),
          json_extract(c.detail, '$.InventoryType')) AS inventory_type,
        CASE WHEN coalesce(json_extract(i.summary, '$.inventoryType'),
          json_extract(i.detail, '$.InventoryType')) IS NULL
          THEN c.source ELSE i.source END AS inventory_source
      FROM (SELECT item_id, min(position) AS position FROM members GROUP BY item_id) AS m
      LEFT JOIN records AS i ON i.type = 'item' AND i.id = m.item_id
      LEFT JOIN records AS c ON c.type = 'item-client' AND c.id = m.item_id
      ORDER BY m.position
    `
  ).all(listedItems, listedItems, record.id)
  const bySlot = new Map<string, SetMember[]>()
  const unresolvedMembers: SetMember[] = []
  for (const row of memberRows) {
    const inventoryType = finite(row.inventory_type)
    const member: SetMember = {
      itemId: String(row.item_id),
      name: optionalText(row.name),
      inventoryType,
      inventorySource: optionalText(row.inventory_source)
    }
    const slot = inventoryType === undefined ? undefined : inventorySlots[inventoryType]
    if (slot === undefined) {
      unresolvedMembers.push(member)
    } else {
      const group = bySlot.get(slot) ?? []
      group.push(member)
      bySlot.set(slot, group)
    }
  }
  const slotGroups = Array.from(bySlot, ([slot, group]): SetSlot => ({
    slot,
    capacity: wearableCapacity(slot, group),
    members: group
  }))
  const knownWearableSlotCount = slotGroups.reduce((total, { capacity }) => total + capacity, 0)
  const complete = listedItems !== null && unresolvedMembers.length === 0
  const status = complete ? 'known' : slotGroups.length > 0 ? 'partial' : 'unknown'
  const bonuses = statement(
    db,
    `
      SELECT l.to_id AS spell_id, s.name AS spell_name,
        json_extract(l.detail, '$.requiredPieces') AS pieces
      FROM links AS l LEFT JOIN records AS s ON s.type = 'spell' AND s.id = l.to_id
      WHERE l.from_type = 'item-set' AND l.from_id = ? AND l.relation = 'bonus-spell'
      AND l.to_type = 'spell' ORDER BY pieces, l.link_id
    `
  )
    .all(record.id)
    .map((row): SetBonus => ({
      spellId: String(row.spell_id),
      spellName: optionalText(row.spell_name),
      requiredPieces: finite(row.pieces)
    }))
  return {
    status,
    source: record.source,
    listedItemCount:
      listedItems === null && memberRows.length === 0 ? undefined : memberRows.length,
    wearableSlotCount: complete ? knownWearableSlotCount : undefined,
    knownWearableSlotCount: status === 'partial' ? knownWearableSlotCount : undefined,
    unresolvedMembers,
    slotGroups,
    bonuses
  }
}
