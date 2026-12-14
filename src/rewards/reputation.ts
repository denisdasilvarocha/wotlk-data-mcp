import { finite, optionalText } from '../shared/values.ts'
import { statement } from '../statements.ts'

import type { CatalogRecord } from '../catalog-types.ts'
import type { RewardStatus } from '../rewards.ts'
import type { DatabaseSync } from 'node:sqlite'

type RateField =
  | 'quest_daily_rate'
  | 'quest_weekly_rate'
  | 'quest_monthly_rate'
  | 'quest_repeatable_rate'
  | 'quest_rate'

const questSlots = [1, 2, 3, 4, 5]
const assumptions =
  'Eligible character, default global and low-level rates, no player bonuses. Direct quest reward before standing limits or spillover.'

function completeSource(db: DatabaseSync, type: string): string | undefined {
  const row = statement(
    db,
    `
      SELECT min(s.id) AS id FROM source_types AS t JOIN sources AS s ON s.id = t.source
      WHERE t.type = ?
      HAVING count(*) > 0 AND count(*) FILTER (WHERE s.status != 'loaded') = 0
    `
  ).get(type)
  return optionalText(row?.id)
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

function scaledAmount(base: number | undefined, rate: number | undefined): number | undefined {
  if (base === 0) {
    return 0
  }
  if (base === undefined || rate === undefined || rate < 0) {
    return undefined
  }
  const percent = Math.fround(100 * Math.fround(rate))
  const product = Math.fround(Math.fround(base) * percent)
  return Math.trunc(Math.fround(product / 100)) || 0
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
  status: RewardStatus
  source: string
  assumptions: string
  flags?: number
  specialFlags?: number
  rateField?: RateField
  rewards: ReputationReward[]
}

export function questReputation(db: DatabaseSync, record: CatalogRecord): QuestReputation {
  const flags = finite(record.detail?.Flags)
  const { source } = record
  const rows = statement(
    db,
    `
      SELECT l.to_id, f.name, json_extract(l.detail, '$.slot') AS slot,
        json_extract(l.detail, '$.valueId') AS value_id,
        json_extract(l.detail, '$.override') AS override
      FROM links AS l LEFT JOIN records AS f ON f.type = 'faction' AND f.id = l.to_id
      WHERE l.from_type = 'quest' AND l.from_id = ? AND l.relation = 'reputation-reward'
      AND l.to_type = 'faction'
      ORDER BY l.link_id
    `
  ).all(record.id)

  if (rows.length === 0) {
    const noFactionRewards = questSlots.every(
      (slot) => record.detail?.[`RewardFactionID${slot}`] === 0
    )
    return { status: noFactionRewards ? 'known' : 'unknown', source, assumptions, rewards: [] }
  }
  const settings = statement(
    db,
    `SELECT json_extract(detail, '$.SpecialFlags') AS flags FROM records
      WHERE type = 'quest-settings' AND id = ?`
  ).get(record.id)
  const specialFlags =
    finite(settings?.flags) ??
    (settings === undefined && completeSource(db, 'quest-settings') ? 0 : undefined)
  const rateField = questRateField(flags, specialFlags)
  const rateSource = completeSource(db, 'reputation-rate')
  const value = statement(
    db,
    `
    SELECT source, json_extract(detail, ?) AS amount FROM records
    WHERE type = ? AND id = ?
  `
  )
  const ratePath = rateField === undefined ? null : `$.${rateField}`

  const rewards = rows.map((row): ReputationReward => {
    const factionId = String(row.to_id)
    const valueId = finite(row.value_id)
    const override = finite(row.override)
    const lookup =
      override === 0 && valueId !== undefined && Number.isInteger(valueId)
        ? { rowId: valueId < 0 ? '2' : '1', difficultyIndex: Math.abs(valueId) }
        : undefined
    const base =
      lookup && lookup.difficultyIndex < 10
        ? value.get(`$.Difficulty[${lookup.difficultyIndex}]`, 'quest-faction-reward', lookup.rowId)
        : undefined
    const overridden = override !== undefined && override !== 0
    const baseAmount = overridden ? Math.trunc(override / 100) : finite(base?.amount)
    const factionRateRow = value.get(ratePath, 'reputation-rate', factionId)
    const factionRate =
      finite(factionRateRow?.amount) ?? (factionRateRow === undefined && rateSource ? 1 : undefined)
    return {
      factionId,
      factionName: optionalText(row.name),
      slot: finite(row.slot),
      valueId,
      override,
      lookup,
      baseAmount,
      baseSource: overridden ? source : optionalText(base?.source),
      factionRate,
      factionRateSource:
        optionalText(factionRateRow?.source) ?? (factionRate === 1 ? rateSource : undefined),
      ordinaryAmount: scaledAmount(baseAmount, factionRate)
    }
  })
  const resolved = rewards.filter((reward) => reward.ordinaryAmount !== undefined).length
  const status = resolved === rewards.length ? 'known' : resolved > 0 ? 'partial' : 'unknown'
  return { status, source, assumptions, flags, specialFlags, rateField, rewards }
}
