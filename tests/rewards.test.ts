import { writeDbcLinks } from '../src/dbc-links.ts'
import { rewardFacts } from '../src/rewards.ts'
import { createWriter } from '../src/storage.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vite-plus/test'

import type { CatalogRecord, CatalogWriter } from '../src/catalog-types.ts'

function add(
  writer: CatalogWriter,
  type: string,
  id: string,
  name: string,
  detail: Record<string, unknown>,
  summary?: Record<string, unknown>
): CatalogRecord {
  const record = { type, id, name, source: type, locator: `${type}:${id}`, detail, summary }
  writer.record(record)
  return record
}

function coverage(writer: CatalogWriter, type: string, status: 'loaded' | 'missing'): void {
  writer.source({
    id: type,
    input: type,
    revision: 'fixture',
    build: 12340,
    sha256: '',
    redistribution: 'local',
    purpose: type,
    status,
    rows: 0,
    types: [type]
  })
}

function questReward(
  writer: CatalogWriter,
  factionId: string,
  valueId: number,
  override: number
): void {
  writer.link({
    fromType: 'quest',
    fromId: '1',
    relation: 'reputation-reward',
    toType: 'faction',
    toId: factionId,
    source: 'quest',
    detail: { slot: 1, valueId, override }
  })
}

it.each([
  ['quest_daily_rate', 0x9000, 0x11, 5, 0, 250, 2, 500],
  ['quest_weekly_rate', 0x8000, 0x11, -5, 0, -250, 3, -750],
  ['quest_monthly_rate', 0, 0x11, 5, 0, 250, 4, 1000],
  ['quest_repeatable_rate', 0, 1, 5, 0, 250, 0, 0],
  ['quest_rate', 0, 0, 5, 300099, 3000, 1.3, 3900]
])(
  'uses %s for the ordinary reputation reward',
  (rateField, flags, specialFlags, valueId, override, baseAmount, factionRate, ordinaryAmount) => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    const quest = add(writer, 'quest', '1', 'Quest', { Flags: flags })
    add(writer, 'quest-settings', '1', 'Quest settings', { SpecialFlags: specialFlags })
    add(writer, 'quest-faction-reward', '1', 'Reputation gains', {
      Difficulty: [0, 10, 25, 75, 150, 250]
    })
    add(writer, 'quest-faction-reward', '2', 'Reputation losses', {
      Difficulty: [0, -10, -25, -75, -150, -250]
    })
    add(writer, 'faction', '2', 'Faction', {})
    add(writer, 'reputation-rate', '2', 'Faction rate', {
      quest_rate: 1.3,
      quest_daily_rate: 2,
      quest_weekly_rate: 3,
      quest_monthly_rate: 4,
      quest_repeatable_rate: 0
    })
    questReward(writer, '2', valueId, override)

    expect(rewardFacts(db, quest)).toMatchObject({
      reputation: {
        status: 'known',
        rateField,
        rewards: [
          { factionName: 'Faction', valueId, override, baseAmount, factionRate, ordinaryAmount }
        ]
      }
    })
  }
)

it('defaults an absent faction rate only when the table is covered', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const quest = add(writer, 'quest', '1', 'Quest', { Flags: 0 })
  questReward(writer, '7', 0, 50000)

  expect(rewardFacts(db, quest)).toMatchObject({
    reputation: { status: 'unknown', rewards: [{ baseAmount: 500, ordinaryAmount: undefined }] }
  })

  coverage(writer, 'reputation-rate', 'loaded')
  expect(rewardFacts(db, quest)).toMatchObject({
    reputation: {
      status: 'known',
      rewards: [{ baseAmount: 500, factionRate: 1, ordinaryAmount: 500 }]
    }
  })
})

it('reports unknown when the quest reward columns or lookup are missing', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const quest = add(writer, 'quest', '1', 'Quest', { Flags: 0 })
  coverage(writer, 'reputation-rate', 'loaded')
  expect(rewardFacts(db, quest)).toMatchObject({ reputation: { status: 'unknown', rewards: [] } })

  questReward(writer, '7', 5, 0)
  expect(rewardFacts(db, quest)).toMatchObject({
    reputation: {
      status: 'unknown',
      rewards: [{ lookup: { rowId: '1', difficultyIndex: 5 }, ordinaryAmount: undefined }]
    }
  })
})

it('groups alternatives by wearable slot and counts fingers and trinkets separately', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const detail = { ItemID: [1, 2, 3, 4, 5, 6, 6, 0], SetSpellID: [7], SetThreshold: [5] }
  const set = add(writer, 'item-set', '1', 'Set', detail)
  writeDbcLinks('ItemSet', set.id, detail, set.source, writer)
  add(writer, 'spell', '7', 'Set bonus', {})
  add(writer, 'item', '1', 'Chest', { InventoryType: 5 })
  add(writer, 'item', '2', 'Robe', { InventoryType: 20 })
  add(writer, 'item', '3', 'First Ring', { InventoryType: 11 })
  add(writer, 'item-client', '4', 'Second Ring', { InventoryType: 11 })
  add(writer, 'item', '5', 'First Trinket', { InventoryType: 12 })
  add(writer, 'item', '6', 'Second Trinket', { InventoryType: 12 })

  expect(rewardFacts(db, set)).toMatchObject({
    itemSet: {
      status: 'known',
      listedItemCount: 6,
      wearableSlotCount: 5,
      slotGroups: [
        { slot: 'chest', capacity: 1, members: [{ itemId: '1' }, { itemId: '2' }] },
        {
          slot: 'finger',
          capacity: 2,
          members: [{ itemId: '3' }, { itemId: '4', inventorySource: 'item-client' }]
        },
        { slot: 'trinket', capacity: 2, members: [{ itemId: '5' }, { itemId: '6' }] }
      ],
      bonuses: [{ spellId: '7', spellName: 'Set bonus', requiredPieces: 5 }]
    }
  })
})

it('preserves unresolved set member IDs and leaves the full slot count unknown', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const set = add(writer, 'item-set', '1', 'Set', { ItemID: [1, 2] })
  add(writer, 'item', '1', 'Hat', { InventoryType: 1 })

  expect(rewardFacts(db, set)).toMatchObject({
    itemSet: {
      status: 'partial',
      listedItemCount: 2,
      wearableSlotCount: undefined,
      knownWearableSlotCount: 1,
      unresolvedMembers: [{ itemId: '2' }]
    }
  })
})

function criterion(
  writer: CatalogWriter,
  id: string,
  target: string,
  type: number,
  asset: number,
  quantity: number,
  order: number
): void {
  const summary = { Type: type, Asset_ID: asset, Quantity: quantity }
  add(writer, 'achievement-criteria', id, `Criterion ${id}`, { Ui_order: order }, summary)
  writer.link({
    fromType: 'achievement-criteria',
    fromId: id,
    relation: 'achievement-id',
    toType: 'achievement',
    toId: target,
    source: 'achievement-criteria'
  })
}

it.each([
  [54, 'perform-emote', 'emotes-text'],
  [69, 'be-spell-target', 'spell']
] as const)('links achievement criterion type %s as %s to %s', (type, relation, targetType) => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const fields = { Type: type, Asset_ID: 123, Quantity: 2 }
  const record = add(writer, 'achievement-criteria', '1', 'Criterion', fields)
  add(writer, targetType, '123', 'Target', {})
  writeDbcLinks('Achievement_Criteria', record.id, fields, record.source, writer)

  const links = db.prepare(`
    SELECT relation, to_type, to_id, json_extract(detail, '$.criteriaType') AS criteriaType,
      json_extract(detail, '$.quantity') AS quantity
    FROM links WHERE from_type = 'achievement-criteria' AND from_id = ?
  `)
  expect(links.all(record.id)).toEqual([
    { relation, to_type: targetType, to_id: '123', criteriaType: type, quantity: 2 }
  ])
})

it('links achievements by ID and exposes summed faction-specific zone progress', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const meta = add(writer, 'achievement', '1', 'Loremaster', {
    Faction: 0,
    Flags: 0,
    Shares_criteria: 2,
    Minimum_criteria: 1
  })
  add(writer, 'achievement', '2', 'Loremaster', { Faction: 1, Flags: 0 })
  add(writer, 'achievement', '3', 'Zone Loremaster', { Faction: 0, Flags: 8 })
  add(writer, 'area', '4', 'First zone', {})
  add(writer, 'area', '5', 'Second zone', {})
  criterion(writer, '11', '2', 8, 3, 0, 1)
  criterion(writer, '13', '3', 11, 5, 130, 2)
  criterion(writer, '12', '3', 11, 4, 130, 1)

  expect(rewardFacts(db, meta)).toMatchObject({
    achievement: {
      faction: 'horde',
      sharesCriteriaWith: '2',
      criterionCount: 1,
      completion: { mode: 'criteria', requiredCriteria: 1 },
      criteria: [
        {
          id: '11',
          requiredCount: 1,
          achievement: {
            id: '3',
            name: 'Zone Loremaster',
            faction: 'horde',
            objectives: {
              completion: { mode: 'sum', requiredProgress: 130 },
              criteria: [
                {
                  id: '12',
                  quantity: 130,
                  requiredCount: undefined,
                  zone: { id: '4', name: 'First zone' }
                },
                {
                  id: '13',
                  quantity: 130,
                  requiredCount: undefined,
                  zone: { id: '5', name: 'Second zone' }
                }
              ]
            }
          }
        }
      ]
    }
  })
})

it('retains the total criterion count when the default lookup truncates a long list', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const achievement = add(writer, 'achievement', '1', 'Explore', { Faction: -1, Flags: 0 })
  for (let id = 1; id <= 30; id += 1) {
    criterion(writer, String(id), achievement.id, 43, id, 1, id)
  }

  expect(rewardFacts(db, achievement)).toMatchObject({
    achievement: {
      faction: 'both',
      criterionCount: 30,
      omittedCriteria: 6,
      completion: { mode: 'criteria', requiredCriteria: 30 }
    }
  })
})

it.each([
  [700, 700],
  [701, undefined]
])(
  'accounts for omitted values when finding a summed target (%s in the last criterion)',
  (lastQuantity, requiredProgress) => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    const achievement = add(writer, 'achievement', '1', 'Loremaster', { Faction: 1, Flags: 8 })
    for (let id = 1; id <= 63; id += 1) {
      criterion(writer, String(id), achievement.id, 11, id, id === 63 ? lastQuantity : 700, id)
    }

    expect(rewardFacts(db, achievement)).toMatchObject({
      achievement: {
        criterionCount: 63,
        omittedCriteria: 39,
        completion: { mode: 'sum', requiredProgress },
        criteria: expect.arrayContaining([
          expect.objectContaining({ id: '1', quantity: 700, requiredCount: undefined })
        ])
      }
    })
  }
)
