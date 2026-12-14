import { achievement } from './rewards/achievement.ts'
import { itemSet } from './rewards/item-set.ts'
import { questReputation } from './rewards/reputation.ts'

import type { CatalogRecord } from './catalog-types.ts'
import type { DatabaseSync } from 'node:sqlite'

export type RewardStatus = 'known' | 'partial' | 'unknown'

type RewardFacts =
  | { reputation: ReturnType<typeof questReputation> }
  | { itemSet: ReturnType<typeof itemSet> }
  | { achievement: ReturnType<typeof achievement> }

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
