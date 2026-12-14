import { finite, optionalText } from '../shared/values.ts'
import { statement } from '../statements.ts'
import { completeAchievement, achievementCompletion, criterionRequiredCount } from './completion.ts'

import type { CatalogRecord } from '../catalog-types.ts'
import type { RewardStatus } from '../rewards.ts'
import type { Completion } from './completion.ts'
import type { DatabaseSync } from 'node:sqlite'

interface NamedRecord {
  id: string
  name?: string
}

interface AchievementCriterion extends NamedRecord {
  type?: number
  assetId?: number
  quantity?: number
  requiredCount?: number
  zone?: NamedRecord
  achievement?: NamedRecord & { faction?: string; objectives?: AchievementObjectives }
}

interface AchievementObjectives {
  status: RewardStatus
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

function achievementObjectives(
  db: DatabaseSync,
  id: string,
  flags: number | undefined,
  minimum: number | undefined,
  depth: number,
  budget: { left: number }
): AchievementObjectives {
  const rows = statement(
    db,
    `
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
        WHEN ${completeAchievement} THEN 'achievement' WHEN ${completeQuestsInZone} THEN 'area' END
        AND a.id = CAST(json_extract(c.summary, '$.Asset_ID') AS TEXT)
      WHERE l.to_type = 'achievement' AND l.to_id = ?
        AND l.from_type = 'achievement-criteria' AND l.relation = 'achievement-id'
      ORDER BY json_extract(c.detail, '$.Ui_order'), l.link_id LIMIT ?
    `
  ).all(id, depth === 0 ? criterionLimit : Math.min(criterionLimit, budget.left))
  if (depth > 0) {
    budget.left -= rows.length
  }
  const [aggregates] = rows
  const criterionCount = finite(aggregates?.criterion_count) ?? 0
  const omittedCriteria = criterionCount - rows.length || undefined
  const completion = achievementCompletion(flags, minimum, criterionCount, aggregates)
  const status =
    criterionCount === 0
      ? 'unknown'
      : aggregates?.available_count === criterionCount
        ? 'known'
        : 'partial'
  const criteria = rows.map((row): AchievementCriterion => {
    const type = finite(row.criteria_type)
    const quantity = finite(row.quantity)
    const assetId = finite(row.asset_id)
    const criterion: AchievementCriterion = {
      id: String(row.from_id),
      name: optionalText(row.name),
      type,
      assetId,
      quantity,
      requiredCount:
        completion.mode === 'criteria' ? criterionRequiredCount(type, quantity) : undefined
    }
    if (assetId === undefined) {
      return criterion
    }
    const asset = { id: String(assetId), name: optionalText(row.asset_name) }
    if (type === completeQuestsInZone) {
      criterion.zone = asset
    }
    if (type === completeAchievement) {
      const shares = finite(row.shares)
      criterion.achievement = {
        ...asset,
        faction: achievementFaction(row.faction),
        objectives:
          depth < 2 && budget.left > 0 && asset.name !== undefined
            ? achievementObjectives(
                db,
                shares ? String(shares) : asset.id,
                finite(row.flags),
                finite(row.minimum),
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

export function achievement(db: DatabaseSync, record: CatalogRecord): Achievement {
  const shares = finite(record.detail?.Shares_criteria)
  const sharesCriteriaWith = shares ? String(shares) : undefined
  const objectives = achievementObjectives(
    db,
    sharesCriteriaWith ?? record.id,
    finite(record.detail?.Flags),
    finite(record.detail?.Minimum_criteria),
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
