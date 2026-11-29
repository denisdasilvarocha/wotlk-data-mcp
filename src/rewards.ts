import type { CatalogRecord } from './catalog-types.ts'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'

type Row = Record<string, SQLOutputValue>
type Status = 'known' | 'partial' | 'unknown'
type RateField =
  | 'quest_daily_rate'
  | 'quest_weekly_rate'
  | 'quest_monthly_rate'
  | 'quest_repeatable_rate'
  | 'quest_rate'

const questSlots = [1, 2, 3, 4, 5]
const questReputationAssumptions =
  'Eligible character, default global and low-level rates, no player bonuses. Direct quest reward before standing limits or spillover.'

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function string(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function completeSource(db: DatabaseSync, type: string): string | undefined {
  const row = db
    .prepare(`
      SELECT min(s.id) AS id FROM source_types AS t JOIN sources AS s ON s.id = t.source
      WHERE t.type = ?
      HAVING count(*) > 0 AND count(*) FILTER (WHERE s.status != 'loaded') = 0
    `)
    .get(type)
  return string(row?.id)
}

function questRateField(
  flags: number | undefined,
  specialFlags: number | undefined
): RateField | undefined {
  if (flags === undefined) {
    return undefined
  }
  if ((flags & 0x1000) !== 0) {
    return 'quest_daily_rate'
  }
  if ((flags & 0x8000) !== 0) {
    return 'quest_weekly_rate'
  }
  if (specialFlags === undefined) {
    return undefined
  }
  if ((specialFlags & 0x10) !== 0) {
    return 'quest_monthly_rate'
  }
  return (specialFlags & 1) !== 0 ? 'quest_repeatable_rate' : 'quest_rate'
}

interface ReputationReward {
  factionId: string
  factionName?: string
  slot?: number
  valueId?: number
  override?: number
  lookup?: { rowId: string; difficultyIndex: number }
  baseAmount?: number
  baseSource?: string
  factionRate?: number
  factionRateSource?: string
  ordinaryAmount?: number
}

interface QuestReputation {
  status: Status
  source: string
  assumptions: string
  flags?: number
  specialFlags?: number
  rateField?: RateField
  rewards: ReputationReward[]
}

function questReputation(db: DatabaseSync, record: CatalogRecord): QuestReputation {
  const flags = number(record.detail?.Flags)
  const { source } = record
  const assumptions = questReputationAssumptions
  const rows = db
    .prepare(`
      SELECT l.to_id, f.name, json_extract(l.detail, '$.slot') AS slot,
        json_extract(l.detail, '$.valueId') AS value_id,
        json_extract(l.detail, '$.override') AS override
      FROM links AS l LEFT JOIN records AS f ON f.type = 'faction' AND f.id = l.to_id
      WHERE l.from_type = 'quest' AND l.from_id = ? AND l.relation = 'reputation-reward'
      AND l.to_type = 'faction'
      ORDER BY l.link_id
    `)
    .all(record.id)

  if (rows.length === 0) {
    const noFactionRewards = questSlots.every(
      (slot) => record.detail?.[`RewardFactionID${slot}`] === 0
    )
    return { status: noFactionRewards ? 'known' : 'unknown', source, assumptions, rewards: [] }
  }
  const settings = db
    .prepare(`SELECT json_extract(detail, '$.SpecialFlags') AS flags FROM records
      WHERE type = 'quest-settings' AND id = ?`)
    .get(record.id)
  const specialFlags =
    number(settings?.flags) ??
    (settings === undefined && completeSource(db, 'quest-settings') ? 0 : undefined)
  const rateField = questRateField(flags, specialFlags)
  const rateSource = completeSource(db, 'reputation-rate')
  const rate = db.prepare(`
    SELECT source, json_extract(detail, ?) AS rate FROM records
    WHERE type = 'reputation-rate' AND id = ?
  `)
  const lookupBase = db.prepare(`
    SELECT source, json_extract(detail, ?) AS amount FROM records
    WHERE type = 'quest-faction-reward' AND id = ?
  `)

  const rewards = rows.map((row): ReputationReward => {
    const factionId = String(row.to_id)
    const valueId = number(row.value_id)
    const override = number(row.override)
    const lookup =
      override === 0 && valueId !== undefined && Number.isInteger(valueId)
        ? { rowId: valueId < 0 ? '2' : '1', difficultyIndex: Math.abs(valueId) }
        : undefined
    const base =
      lookup && lookup.difficultyIndex < 10
        ? lookupBase.get(`$.Difficulty[${lookup.difficultyIndex}]`, lookup.rowId)
        : undefined
    const overridden = override !== undefined && override !== 0
    const baseAmount = overridden ? Math.trunc(override / 100) : number(base?.amount)
    const factionRateRow = rate.get(rateField === undefined ? null : `$.${rateField}`, factionId)
    const factionRate =
      number(factionRateRow?.rate) ?? (factionRateRow === undefined && rateSource ? 1 : undefined)
    let ordinaryAmount: number | undefined
    if (baseAmount === 0) {
      ordinaryAmount = 0
    } else if (baseAmount !== undefined && factionRate !== undefined && factionRate >= 0) {
      // The server calculates the percentage using single-precision floats.
      const percent = Math.fround(100 * Math.fround(factionRate))
      const product = Math.fround(Math.fround(baseAmount) * percent)
      ordinaryAmount = Math.trunc(Math.fround(product / 100)) || 0
    }
    return {
      factionId,
      factionName: string(row.name),
      slot: number(row.slot),
      valueId,
      override,
      lookup,
      baseAmount,
      baseSource: overridden ? source : string(base?.source),
      factionRate,
      factionRateSource:
        string(factionRateRow?.source) ?? (factionRate === 1 ? rateSource : undefined),
      ordinaryAmount
    }
  })
  const resolved = rewards.filter((reward) => reward.ordinaryAmount !== undefined).length
  const status = resolved === rewards.length ? 'known' : resolved > 0 ? 'partial' : 'unknown'
  return { status, source, assumptions, flags, specialFlags, rateField, rewards }
}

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
  status: Status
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
    const main = members.filter((member) => mainHandTypes.has(member.inventoryType ?? 0))
    const off = members.filter((member) => offHandTypes.has(member.inventoryType ?? 0))
    return main.some((mainHand) => off.some((offHand) => mainHand !== offHand)) ? 2 : 1
  }
  if (slot === 'finger' || slot === 'trinket') {
    return Math.min(members.length, 2)
  }
  if (slot === 'bag') {
    return Math.min(members.length, 4)
  }
  return 1
}

function itemSet(db: DatabaseSync, record: CatalogRecord): ItemSet {
  const listed = record.detail?.ItemID
  const listedItems = Array.isArray(listed) ? JSON.stringify(listed) : null
  const memberRows = db
    .prepare(`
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
    `)
    .all(listedItems, listedItems, record.id)
  const bySlot = new Map<string, SetMember[]>()
  const unresolvedMembers: SetMember[] = []
  for (const row of memberRows) {
    const inventoryType = number(row.inventory_type)
    const member: SetMember = {
      itemId: String(row.item_id),
      name: string(row.name),
      inventoryType,
      inventorySource: string(row.inventory_source)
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
  const bonuses = db
    .prepare(`
      SELECT l.to_id AS spell_id, s.name AS spell_name,
        json_extract(l.detail, '$.requiredPieces') AS pieces
      FROM links AS l LEFT JOIN records AS s ON s.type = 'spell' AND s.id = l.to_id
      WHERE l.from_type = 'item-set' AND l.from_id = ? AND l.relation = 'bonus-spell'
      AND l.to_type = 'spell' ORDER BY pieces, l.link_id
    `)
    .all(record.id)
    .map((row): SetBonus => ({
      spellId: String(row.spell_id),
      spellName: string(row.spell_name),
      requiredPieces: number(row.pieces)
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

interface NamedRecord {
  id: string
  name?: string
}

interface AchievementCriterion {
  id: string
  name?: string
  type?: number
  assetId?: number
  quantity?: number
  requiredCount?: number
  zone?: NamedRecord
  achievement?: NamedRecord & { faction?: string; objectives?: AchievementObjectives }
}

type Completion =
  | { mode: 'statistic' }
  | { mode: 'sum'; requiredProgress?: number }
  | { mode: 'criteria'; requiredCriteria?: number }

interface AchievementObjectives {
  status: Status
  criterionCount: number
  omittedCriteria?: number
  completion: Completion
  criteria: AchievementCriterion[]
}

interface Achievement extends AchievementObjectives {
  faction?: string
  source: string
  sharesCriteriaWith?: string
}

const completeAchievement = 8
const completeQuestsInZone = 11
const criterionLimit = 24
const nestedCriterionBudget = 48

function achievementFaction(value: unknown): string | undefined {
  switch (value) {
    case 1:
      return 'alliance'
    case 0:
      return 'horde'
    case -1:
      return 'both'
  }
  return undefined
}

function criterionRequiredCount(
  type: number | undefined,
  quantity: number | undefined
): number | undefined {
  switch (type) {
    case completeAchievement:
    case 27: // Complete a quest.
    case 34: // Learn a spell.
    case 43: // Explore an area.
      return 1
    case 40: // Learn a skill rank.
      return quantity === undefined ? undefined : quantity * 75
    case 115: // Earn achievement points.
      return 9000
  }
  return quantity !== undefined && quantity > 0 ? quantity : undefined
}

function achievementCompletion(
  flags: number | undefined,
  minimum: number | undefined,
  criterionCount: number,
  aggregates: Row | undefined
): Completion {
  if (flags === undefined) {
    return { mode: 'criteria' }
  }
  if ((flags & 1) !== 0) {
    return { mode: 'statistic' }
  }
  if ((flags & 8) !== 0) {
    const minimumQuantity = number(aggregates?.minimum_quantity)
    const maximumQuantity = number(aggregates?.maximum_quantity)
    return {
      mode: 'sum',
      requiredProgress:
        aggregates?.quantity_count === criterionCount && minimumQuantity === maximumQuantity
          ? minimumQuantity
          : undefined
    }
  }
  const requiredCriteria = minimum !== undefined && minimum > 0 ? minimum : criterionCount
  return { mode: 'criteria', requiredCriteria: requiredCriteria > 0 ? requiredCriteria : undefined }
}

function achievementObjectives(
  db: DatabaseSync,
  id: string,
  flags: number | undefined,
  minimum: number | undefined,
  depth: number,
  budget: { left: number }
): AchievementObjectives {
  const rows = db
    .prepare(`
      SELECT l.from_id, c.name, json_extract(c.summary, '$.Type') AS criteria_type,
        json_extract(c.summary, '$.Quantity') AS quantity,
        json_extract(c.summary, '$.Asset_ID') AS asset_id, a.name AS asset_name,
        json_extract(a.detail, '$.Faction') AS faction,
        json_extract(a.detail, '$.Flags') AS flags,
        json_extract(a.detail, '$.Minimum_criteria') AS minimum,
        json_extract(a.detail, '$.Shares_criteria') AS shares,
        count(*) OVER () AS criterion_count,
        count(json_extract(c.summary, '$.Type')) OVER () AS available_count,
        count(json_extract(c.summary, '$.Quantity')) OVER () AS quantity_count,
        min(json_extract(c.summary, '$.Quantity')) OVER () AS minimum_quantity,
        max(json_extract(c.summary, '$.Quantity')) OVER () AS maximum_quantity
      FROM links AS l
      LEFT JOIN records AS c ON c.type = 'achievement-criteria' AND c.id = l.from_id
      LEFT JOIN records AS a ON a.type = CASE json_extract(c.summary, '$.Type')
        WHEN 8 THEN 'achievement' WHEN 11 THEN 'area' END
        AND a.id = CAST(json_extract(c.summary, '$.Asset_ID') AS TEXT)
      WHERE l.to_type = 'achievement' AND l.to_id = ?
        AND l.from_type = 'achievement-criteria' AND l.relation = 'achievement-id'
      ORDER BY json_extract(c.detail, '$.Ui_order'), l.link_id LIMIT ?
    `)
    .all(id, depth === 0 ? criterionLimit : Math.min(criterionLimit, budget.left))
  if (depth > 0) {
    budget.left -= rows.length
  }
  const [aggregates] = rows
  const criterionCount = number(aggregates?.criterion_count) ?? 0
  const omittedCriteria = criterionCount - rows.length || undefined
  const completion = achievementCompletion(flags, minimum, criterionCount, aggregates)
  const status =
    criterionCount === 0
      ? 'unknown'
      : aggregates?.available_count === criterionCount
        ? 'known'
        : 'partial'
  const criteria = rows.map((row): AchievementCriterion => {
    const type = number(row.criteria_type)
    const quantity = number(row.quantity)
    const assetId = number(row.asset_id)
    const criterion: AchievementCriterion = {
      id: String(row.from_id),
      name: string(row.name),
      type,
      assetId,
      quantity,
      requiredCount:
        completion.mode === 'criteria' ? criterionRequiredCount(type, quantity) : undefined
    }
    if (assetId === undefined) {
      return criterion
    }
    const asset = { id: String(assetId), name: string(row.asset_name) }
    if (type === completeQuestsInZone) {
      criterion.zone = asset
    }
    if (type === completeAchievement) {
      const shares = number(row.shares)
      criterion.achievement = {
        ...asset,
        faction: achievementFaction(row.faction),
        objectives:
          depth < 2 && budget.left > 0 && asset.name !== undefined
            ? achievementObjectives(
                db,
                shares ? String(shares) : asset.id,
                number(row.flags),
                number(row.minimum),
                depth + 1,
                budget
              )
            : undefined
      }
    }
    return criterion
  })
  return { status, criterionCount, omittedCriteria, completion, criteria }
}

function achievement(db: DatabaseSync, record: CatalogRecord): Achievement {
  const shares = number(record.detail?.Shares_criteria)
  const sharesCriteriaWith = shares ? String(shares) : undefined
  const objectives = achievementObjectives(
    db,
    sharesCriteriaWith ?? record.id,
    number(record.detail?.Flags),
    number(record.detail?.Minimum_criteria),
    0,
    { left: nestedCriterionBudget }
  )
  return {
    source: record.source,
    faction: achievementFaction(record.summary?.Faction ?? record.detail?.Faction),
    sharesCriteriaWith,
    ...objectives
  }
}

type RewardFacts =
  | { reputation: QuestReputation }
  | { itemSet: ItemSet }
  | { achievement: Achievement }

export function rewardFacts(db: DatabaseSync, record: CatalogRecord): RewardFacts | undefined {
  switch (record.type) {
    case 'quest':
      return { reputation: questReputation(db, record) }
    case 'item-set':
      return { itemSet: itemSet(db, record) }
    case 'achievement':
      return { achievement: achievement(db, record) }
  }
  return undefined
}
