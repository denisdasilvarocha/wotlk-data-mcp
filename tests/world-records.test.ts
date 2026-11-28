import { detail, relationships, search } from '../src/query.ts'
import { createWriter } from '../src/storage.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

import type { WorldRow } from '../src/world-records.ts'

function withWorldRows(
  rows: [table: string, row: WorldRow][],
  check: (db: DatabaseSync) => void
): void {
  const db = new DatabaseSync(':memory:')
  try {
    const write = createWorldRowWriter(createWriter(db))
    for (const [table, row] of rows) {
      write(table, row)
    }
    check(db)
  } finally {
    db.close()
  }
}

test('searches English item names, filters armor, and keeps level fields distinct', () => {
  withWorldRows(
    [
      [
        'item_template',
        {
          entry: 6119,
          name: "Neophyte's Robe",
          class: 4,
          subclass: 1,
          Quality: 0,
          ItemLevel: 1,
          RequiredLevel: 1
        }
      ],
      [
        'item_template',
        {
          entry: 2455,
          name: 'Minor Mana Potion',
          class: 0,
          subclass: 1,
          Quality: 1,
          ItemLevel: 15,
          RequiredLevel: 5
        }
      ],
      [
        'item_template',
        {
          entry: 19019,
          name: 'Thunderfury, Blessed Blade of the Windseeker',
          class: 2,
          subclass: 7,
          Quality: 5,
          ItemLevel: 80,
          RequiredLevel: 60
        }
      ]
    ],
    (db) => {
      expect(search(db, { types: ['item'], query: 'Neophyte' }).records).toMatchObject([
        { type: 'item', id: '6119', name: "Neophyte's Robe" }
      ])
      expect(
        search(db, {
          types: ['item'],
          filters: { quality: 0, armorSubclass: 1, minItemLevel: 1, maxItemLevel: 1 }
        }).records.map(({ id }) => id)
      ).toEqual(['6119'])
      expect(
        search(db, { types: ['item'], filters: { armorSubclass: 1, minItemLevel: 15 } }).records
      ).toEqual([])
      expect(
        search(db, { types: ['item'], filters: { minItemLevel: 80, maxRequiredLevel: 60 } }).records
      ).toMatchObject([{ id: '19019', summary: { itemLevel: 80, requiredLevel: 60 } }])
      expect(detail(db, { type: 'item', id: '6119' }).record).toMatchObject({
        locator: 'item_template[entry=6119]',
        source: 'tdb:item_template'
      })
    }
  )
})

test('retains distinct quest rewards and criterion and title relationships with missing endpoints', () => {
  withWorldRows(
    [
      [
        'quest_template',
        {
          ID: 103,
          LogTitle: 'Keeper of the Flame',
          RewardItem1: 955,
          RewardAmount1: 1,
          RewardChoiceItemID1: 2455,
          RewardChoiceItemQuantity1: 3
        }
      ],
      ['item_template', { entry: 955, name: 'Scroll of Intellect' }],
      [
        'achievement_criteria_data',
        { criteria_id: 3240, type: 0, value1: 0, value2: 0, ScriptName: '' }
      ],
      ['achievement_reward', { ID: 870, TitleA: 126, TitleH: 127, ItemID: 0 }]
    ],
    (db) => {
      expect(
        relationships(db, { type: 'quest', id: '103', relation: 'guaranteed-reward' }).links
      ).toMatchObject([{ toId: '955', targetAvailable: true, detail: { quantity: 1, slot: 1 } }])
      expect(
        relationships(db, { type: 'quest', id: '103', relation: 'choice-reward' }).links
      ).toMatchObject([{ toId: '2455', targetAvailable: false, detail: { quantity: 3, slot: 1 } }])
      expect(
        relationships(db, { type: 'achievement', id: '870', relation: 'title-reward' }).links
      ).toMatchObject([
        { toId: '126', detail: { faction: 'alliance' } },
        { toId: '127', detail: { faction: 'horde' } }
      ])
      expect(
        relationships(db, { type: 'title', id: '127', direction: 'incoming' }).links
      ).toMatchObject([{ fromType: 'achievement', fromId: '870' }])
      expect(relationships(db, { type: 'achievement-criteria', id: '3240' }).links).toMatchObject([
        { toType: 'achievement-criterion-condition', toId: '3240:0', targetAvailable: true }
      ])
    }
  )
})

test('pages a named gathering node’s placements and preserves its loot groups', () => {
  withWorldRows(
    [
      [
        'gameobject_template',
        { entry: 1731, name: 'Copper Vein', type: 3, displayId: 310, Data0: 38, Data1: 1502 }
      ],
      [
        'gameobject_template',
        { entry: 181248, name: 'Copper Vein', type: 3, displayId: 310, Data0: 38, Data1: 18092 }
      ],
      [
        'gameobject',
        {
          guid: 1672,
          id: 1731,
          map: 0,
          position_x: -766,
          position_y: 1328.19,
          position_z: 77.905,
          spawnMask: 1,
          phaseMask: 1
        }
      ],
      [
        'gameobject',
        {
          guid: 1681,
          id: 1731,
          map: 0,
          position_x: -710,
          position_y: 1204.41,
          position_z: 90.622,
          spawnMask: 1,
          phaseMask: 1
        }
      ],
      [
        'gameobject_loot_template',
        {
          Entry: 1502,
          Item: 774,
          Reference: 0,
          Chance: 5,
          LootMode: 1,
          GroupId: 1,
          MinCount: 1,
          MaxCount: 1
        }
      ],
      [
        'gameobject_loot_template',
        {
          Entry: 1502,
          Item: 2770,
          Reference: 0,
          Chance: 100,
          LootMode: 1,
          GroupId: 0,
          MinCount: 1,
          MaxCount: 4
        }
      ],
      [
        'fishing_loot_template',
        {
          Entry: 1,
          Item: 11000,
          Reference: 11000,
          Chance: 100,
          LootMode: 1,
          GroupId: 1,
          MinCount: 1,
          MaxCount: 1
        }
      ],
      [
        'reference_loot_template',
        {
          Entry: 11000,
          Item: 118,
          Reference: 0,
          Chance: 0.4,
          LootMode: 1,
          GroupId: 1,
          MinCount: 1,
          MaxCount: 1
        }
      ]
    ],
    (db) => {
      expect(search(db, { types: ['game-object'], query: 'Copper Vein' }).records).toMatchObject([
        { id: '1731', name: 'Copper Vein' },
        { id: '181248', name: 'Copper Vein' }
      ])
      const placement = { type: 'game-object', id: '1731', relation: 'spawn', limit: 1 }
      const { links, nextCursor } = relationships(db, placement)
      expect(links).toMatchObject([
        {
          toId: '1672',
          record: {
            summary: { map: 0, x: -766, y: 1328.19, z: 77.905, spawnMask: 1, phaseMask: 1 }
          }
        }
      ])
      expect(nextCursor).toBeDefined()
      expect(relationships(db, { ...placement, cursor: nextCursor }).links).toMatchObject([
        { toId: '1681' }
      ])
      const loot = relationships(db, { type: 'game-object', id: '1731', relation: 'loot' })
      expect(loot.links).toMatchObject([
        { toId: 'gameobject_loot_template:1502', targetAvailable: true }
      ])
      expect(
        relationships(db, {
          type: 'loot-table',
          id: 'gameobject_loot_template:1502',
          relation: 'loot-entry'
        }).links
      ).toMatchObject([
        { record: { summary: { item: 774, chance: 5, groupId: 1 } } },
        { record: { summary: { item: 2770, chance: 100, maxCount: 4 } } }
      ])
      expect(
        relationships(db, {
          type: 'loot-entry',
          id: 'fishing_loot_template:1:11000',
          direction: 'outgoing'
        }).links
      ).toMatchObject([
        { toType: 'loot-table', toId: 'reference_loot_template:11000', targetAvailable: true }
      ])
    }
  )
})

test('links vendor inventory to the named NPC and its stock placement', () => {
  withWorldRows(
    [
      ['item_template', { entry: 2488, name: 'Gladius' }],
      ['creature_template', { entry: 54, name: 'Corina Steele', subname: 'Weaponsmith' }],
      [
        'creature',
        {
          guid: 80338,
          id: 54,
          map: 0,
          position_x: -9464.87,
          position_y: 93.9896,
          position_z: 58.5271
        }
      ],
      ['npc_vendor', { entry: 54, item: 2488, slot: 0, maxcount: 0, incrtime: 0, ExtendedCost: 0 }]
    ],
    (db) => {
      expect(
        relationships(db, { type: 'item', id: '2488', relation: 'sells', direction: 'incoming' })
          .links
      ).toMatchObject([
        {
          record: { type: 'npc', id: '54', name: 'Corina Steele' },
          detail: { stockId: '54:2488:0' }
        }
      ])
      expect(relationships(db, { type: 'npc', id: '54', relation: 'spawn' }).links).toMatchObject([
        { toId: '80338', record: { summary: { map: 0, x: -9464.87, y: 93.9896, z: 58.5271 } } }
      ])
      expect(
        relationships(db, { type: 'npc', id: '54', relation: 'teaches' }).relationshipStatus
      ).toBe('unknown')
    }
  )
})

test('keeps loot restrictions and signed event spawn rules attached to their endpoints', () => {
  withWorldRows(
    [
      [
        'gameobject_loot_template',
        { Entry: 1570, Item: 3706, Reference: 0, Chance: 100, LootMode: 1 }
      ],
      [
        'conditions',
        {
          SourceTypeOrReferenceId: 4,
          SourceGroup: 1570,
          SourceEntry: 3706,
          SourceId: 0,
          ElseGroup: 0,
          ConditionTypeOrReference: 6,
          ConditionTarget: 0,
          ConditionValue1: 469,
          ConditionValue2: 0,
          ConditionValue3: 0,
          ConditionStringValue1: ''
        }
      ],
      ['game_event_gameobject', { guid: 1672, eventEntry: -2 }]
    ],
    (db) => {
      const { links } = relationships(db, {
        type: 'loot-entry',
        id: 'gameobject_loot_template:1570:3706',
        relation: 'condition'
      })
      expect(links).toMatchObject([
        { toType: 'condition', toId: '4:1570:3706:0:0:6:0:469:0:0:', targetAvailable: true }
      ])
      expect(
        detail(db, { type: 'condition', id: '4:1570:3706:0:0:6:0:469:0:0:' }).record?.detail
      ).toMatchObject({
        ConditionValue1: 469,
        ElseGroup: 0
      })
      expect(
        relationships(db, { type: 'world-event', id: '2', relation: 'spawn' }).links
      ).toMatchObject([
        { toType: 'game-object-spawn', toId: '1672', detail: { activeDuringEvent: false } }
      ])
    }
  )
})
