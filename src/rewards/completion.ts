import { finite } from '../shared/values.ts'

import type { Row } from '../query-primitives.ts'

export type Completion =
  | { mode: 'statistic' }
  | { mode: 'sum'; requiredProgress?: number }
  | { mode: 'criteria'; requiredCriteria?: number }

export const completeAchievement = 8
const completeQuest = 27
const learnSpell = 34
const learnSkillRank = 40
const exploreArea = 43
const earnAchievementPoints = 115

export function criterionRequiredCount(
  type: number | undefined,
  quantity: number | undefined
): number | undefined {
  switch (type) {
    case completeAchievement:
    case completeQuest:
    case learnSpell:
    case exploreArea:
      return 1
    case learnSkillRank:
      return quantity === undefined ? undefined : quantity * 75
    case earnAchievementPoints:
      return 9000
  }
  return quantity !== undefined && quantity > 0 ? quantity : undefined
}

export function achievementCompletion(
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
    const minimumQuantity = finite(aggregates?.minimum_quantity)
    const maximumQuantity = finite(aggregates?.maximum_quantity)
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
