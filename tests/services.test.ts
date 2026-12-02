import { craftingMaterials } from '../src/crafting.ts'
import { relationships, search } from '../src/query.ts'
import { itemSources, trainerSpells } from '../src/services.ts'
import { createWriter } from '../src/storage.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

import type { WorldRow } from '../src/world-records.ts'

function lootRow(entry: number, item: number, fields: WorldRow = {}): WorldRow {
  return {
    Entry: entry,
    Item: item,
    Reference: 0,
    Chance: 50,
    QuestRequired: 0,
    GroupId: 0,
    LootMode: 1,
    MinCount: 1,
    MaxCount: 1,
    ...fields
  }
}

test('resolves loot owners through shared references and a cycle', () => {
  using db = new DatabaseSync(':memory:')
  const write = createWorldRowWriter(createWriter(db))
  write('item_template', { entry: 55, name: 'Old Compass' })
  write('creature_template', { entry: 40, name: 'Keeper', difficulty_entry_2: 41 })
  write('creature_template', { entry: 41, name: 'Keeper (2)', lootid: 500 })
  write('creature_template', { entry: 43, name: 'Wrong Group', lootid: 501 })
  write('gameobject_template', { entry: 41, name: 'Lost Crate', type: 3, Data1: 700 })
  write('gameobject_template', { entry: 42, name: 'Dusty Crate', type: 3, Data1: 700 })
  write('reference_loot_template', lootRow(10, 55, { GroupId: 2, Chance: 0, QuestRequired: 1 }))
  write('reference_loot_template', lootRow(20, 1, { Reference: 10, GroupId: 2 }))
  write('reference_loot_template', lootRow(30, 1, { Reference: 10 }))
  write('reference_loot_template', lootRow(10, 2, { Reference: 20 }))
  write('reference_loot_template', lootRow(40, 1, { Reference: 10, GroupId: 3 }))
  write('creature_loot_template', lootRow(500, 1, { Reference: 20, LootMode: 3 }))
  write('creature_loot_template', lootRow(500, 2, { Reference: 30 }))
  write('creature_loot_template', lootRow(500, 3, { Reference: 20, GroupId: 2 }))
  write('creature_loot_template', lootRow(501, 1, { Reference: 40 }))
  write('gameobject_loot_template', lootRow(700, 55))

  const result = itemSources(db, { id: '55' })
  expect(result.item).toMatchObject({ id: '55', name: 'Old Compass' })
  expect(result.status).toBe('known')
  expect(result.sources).toHaveLength(4)
  const [firstPath, secondPath] = result.sources.filter((source) => source.kind === 'creature-drop')
  expect(firstPath).toMatchObject({
    owner: { type: 'npc', id: '41', name: 'Keeper (2)' },
    ownerEvidence: { source: 'tdb:creature_template', locator: 'creature_template[entry=41]' },
    baseNpc: { type: 'npc', id: '40', name: 'Keeper' },
    difficulty: { slot: 2, locator: 'creature_template[entry=40]' },
    path: [
      { tableId: 'creature_loot_template:500', lootMode: 3, referenceId: '20' },
      { tableId: 'reference_loot_template:20', groupId: 2, referenceId: '10' },
      {
        tableId: 'reference_loot_template:10',
        id: 'reference_loot_template:10:55',
        source: 'tdb:reference_loot_template',
        locator: 'reference_loot_template[Entry=10,Item=55]',
        referenceId: null,
        chance: 0,
        questRequired: true,
        groupId: 2
      }
    ]
  })
  expect(secondPath.path.map((step) => step.tableId)).toEqual([
    'creature_loot_template:500',
    'reference_loot_template:30',
    'reference_loot_template:10'
  ])
  const objects = result.sources.filter((source) => source.owner.type === 'game-object')
  expect(objects).toMatchObject([
    {
      kind: 'game-object-loot',
      owner: { id: '41' },
      path: [{ tableId: 'gameobject_loot_template:700' }]
    },
    {
      kind: 'game-object-loot',
      owner: { id: '42' },
      path: [{ tableId: 'gameobject_loot_template:700' }]
    }
  ])

  const first = itemSources(db, { id: '55', limit: 1 })
  const second = itemSources(db, { id: '55', method: 'loot', limit: 2, cursor: first.nextCursor })
  const third = itemSources(db, { id: '55', limit: 1, cursor: second.nextCursor })
  expect(first.nextCursor).toBeDefined()
  expect(second.nextCursor).toBeDefined()
  expect(third.nextCursor).toBeUndefined()
  expect([...first.sources, ...second.sources, ...third.sources]).toEqual(result.sources)
  expect(() => itemSources(db, { id: '56', cursor: first.nextCursor })).toThrow(/invalid cursor/i)
})

test('distinguishes other loot kinds and preserves unnamed owners', () => {
  using db = new DatabaseSync(':memory:')
  const write = createWorldRowWriter(createWriter(db))
  write('item_template', { entry: 55, name: 'Old Compass' })
  write('item_template', { entry: 80, name: 'Dull Sword', DisenchantID: 100 })
  write('creature_template', { entry: 40, name: 'Keeper', pickpocketloot: 100, skinloot: 200 })
  write('disenchant_loot_template', lootRow(100, 55))
  write('pickpocketing_loot_template', lootRow(100, 55))
  write('skinning_loot_template', lootRow(200, 55))
  write('fishing_loot_template', lootRow(100, 55))
  write('item_loot_template', lootRow(100, 55))
  write('milling_loot_template', lootRow(100, 55))
  write('prospecting_loot_template', lootRow(100, 55))
  write('mail_loot_template', lootRow(100, 55))
  write('spell_loot_template', lootRow(100, 55))
  write('reference_loot_template', lootRow(100, 55))

  const { sources, coverage } = itemSources(db, { id: '55' })
  expect(sources.map(({ kind, owner }) => [kind, owner.type, owner.id])).toEqual([
    ['disenchanting', 'item', '80'],
    ['pickpocketing', 'npc', '40'],
    ['skinning', 'npc', '40'],
    ['fishing', 'area', '100'],
    ['item-container', 'item', '100'],
    ['milling', 'item', '100'],
    ['prospecting', 'item', '100'],
    ['mail', 'mail-template', '100'],
    ['spell-loot', 'spell', '100']
  ])
  expect(sources.find(({ kind }) => kind === 'fishing')?.owner).toMatchObject({
    name: null,
    evidence: null
  })
  expect(coverage.domains).toEqual(
    expect.arrayContaining([
      { type: 'npc', status: 'loaded' },
      { type: 'game-object', status: 'missing' },
      { type: 'area', status: 'missing' },
      { type: 'mail-template', status: 'missing' },
      { type: 'spell', status: 'missing' }
    ])
  )
  expect(itemSources(db, { id: '55', method: 'craft' })).toMatchObject({
    status: 'unknown',
    sources: []
  })
  expect(itemSources(db, { id: '56' })).toMatchObject({
    status: 'missing-entity',
    item: { name: null },
    sources: []
  })
})

test('pages loot, sellers, crafting effects and quest rewards without losing their evidence', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const write = createWorldRowWriter(writer)
  write('item_template', { entry: 55, name: 'Old Compass' })
  write('item_template', { entry: 56, name: 'Uncharted Compass' })
  write('creature_template', { entry: 40, name: 'Keeper', lootid: 500 })
  write('creature_loot_template', lootRow(500, 55))
  write('npc_vendor', { entry: 40, item: 55, ExtendedCost: 3, maxcount: 2, incrtime: 120 })
  write('npc_vendor', { entry: 41, item: 55, ExtendedCost: 0 })
  writer.record({
    type: 'world-map-area',
    id: '7',
    name: 'Haven',
    source: 'dbc:WorldMapArea.dbc',
    locator: 'WorldMapArea:7',
    detail: { MapID: 0, AreaID: 12, LocLeft: 100, LocRight: 0, LocTop: 100, LocBottom: 0 }
  })
  for (const guid of [77, 78]) {
    write('creature', { guid, id: 40, map: 0, position_x: 50, position_y: 25, position_z: 0 })
  }
  writer.record({
    type: 'spell',
    id: '90',
    name: 'Craft Compass',
    source: 'dbc:Spell.dbc',
    locator: 'Spell:90'
  })
  writer.link({
    fromType: 'spell',
    fromId: '90',
    relation: 'creates-item',
    toType: 'item',
    toId: '55',
    source: 'dbc:Spell.dbc',
    detail: { effectIndex: 1, effect: 24 }
  })
  write('quest_template', {
    ID: 8,
    LogTitle: 'Pick a Prize',
    RewardChoiceItemID2: 55,
    RewardChoiceItemQuantity2: 3,
    RewardItem1: 55,
    RewardAmount1: 2,
    RequiredItemId1: 55,
    RequiredItemCount1: 10
  })

  const all = itemSources(db, { id: '55', method: 'all' })
  expect(all.status).toBe('known')
  expect(all.sources.map((source) => [source.method, source.owner.id])).toEqual([
    ['loot', '40'],
    ['vendor', '40'],
    ['vendor', '41'],
    ['craft', '90'],
    ['quest', '8'],
    ['quest', '8']
  ])
  for (const method of ['loot', 'vendor', 'craft', 'quest'] as const) {
    expect(itemSources(db, { id: '55', method }).sources).toEqual(
      all.sources.filter((source) => source.method === method)
    )
  }
  expect(all.sources[1]).toMatchObject({
    relation: 'sells',
    owner: { type: 'npc', name: 'Keeper' },
    ownerEvidence: {
      source: 'tdb:npc_vendor',
      locator: 'npc_vendor[entry=40,item=55,ExtendedCost=3]'
    },
    detail: { maxCount: 2, restockSeconds: 120, extendedCostId: 3 },
    location: {
      spawnLimit: 1,
      spawnCount: 2,
      spawns: [
        {
          spawnId: '77',
          source: 'tdb:creature',
          locator: 'creature[guid=77]',
          map: { id: 0 },
          world: { x: 50, y: 25, z: 0 },
          zoneMapStatus: 'estimated-zone',
          estimatedZoneMap: {
            zoneName: 'Haven',
            xPercent: 75,
            yPercent: 50,
            locator: 'WorldMapArea:7'
          }
        }
      ]
    }
  })
  expect(all.sources[2]).toMatchObject({
    owner: { type: 'npc', name: null, evidence: null },
    location: { spawnCount: 0, spawns: [] }
  })
  expect(all.sources[3]).toMatchObject({
    relation: 'creates-item',
    owner: { type: 'spell', name: 'Craft Compass' },
    ownerEvidence: { source: 'dbc:Spell.dbc', locator: 'Spell:90' },
    detail: { effectIndex: 1, effect: 24 }
  })
  expect(all.sources.slice(4)).toMatchObject([
    { relation: 'choice-reward', detail: { slot: 2, quantity: 3 } },
    { relation: 'guaranteed-reward', detail: { slot: 1, quantity: 2 } }
  ])
  expect(all.sources[4].ownerEvidence).toEqual({
    source: 'tdb:quest_template',
    locator: 'quest_template[ID=8]'
  })

  const first = itemSources(db, { id: '55', method: 'all', limit: 1 })
  const second = itemSources(db, { id: '55', method: 'all', limit: 3, cursor: first.nextCursor })
  const third = itemSources(db, { id: '55', method: 'all', limit: 2, cursor: second.nextCursor })
  expect([...first.sources, ...second.sources, ...third.sources]).toEqual(all.sources)
  expect(third.nextCursor).toBeUndefined()
  const vendors = itemSources(db, { id: '55', method: 'vendor', limit: 1 })
  expect(
    itemSources(db, { id: '55', method: 'vendor', cursor: vendors.nextCursor }).sources
  ).toEqual([all.sources[2]])
  expect(() => itemSources(db, { id: '55', method: 'all', cursor: vendors.nextCursor })).toThrow(
    /cursor/i
  )
  expect(() => itemSources(db, { id: '55', method: 'craft', cursor: vendors.nextCursor })).toThrow(
    /cursor/i
  )
  expect(() => itemSources(db, { id: '55', cursor: first.nextCursor })).toThrow(/cursor/i)
  expect(() => itemSources(db, { id: '56', method: 'all', cursor: first.nextCursor })).toThrow(
    /cursor/i
  )
  expect(itemSources(db, { id: '56', method: 'all' })).toMatchObject({
    status: 'unknown',
    sources: []
  })
})

test('exposes item transformations as acquisition evidence, not profession recipes', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const write = createWorldRowWriter(writer)
  write('item_template', { entry: 55, name: 'Transformed Compass' })
  writer.record({
    type: 'spell',
    id: '90',
    name: 'Transform Compass',
    source: 'dbc:Spell.dbc',
    locator: 'Spell:90'
  })
  writer.link({
    fromType: 'spell',
    fromId: '90',
    relation: 'transforms-into-item',
    toType: 'item',
    toId: '55',
    source: 'dbc:Spell.dbc',
    detail: { effectIndex: 0, effect: 34 }
  })
  for (const [relation, toType, toId] of [
    ['spell', 'spell', '90'],
    ['skill-line', 'skill-line', '197']
  ]) {
    writer.link({
      fromType: 'skill-line-ability',
      fromId: '1',
      relation,
      toType,
      toId,
      source: 'dbc'
    })
  }
  expect(search(db, { filters: { acquisitionMethod: 'craft' } }).records).toMatchObject([
    { id: '55', craftingSpells: [{ id: '90', locator: 'Spell:90' }] }
  ])
  expect(itemSources(db, { id: '55', method: 'craft' })).toMatchObject({
    status: 'known',
    sources: [
      {
        relation: 'transforms-into-item',
        ownerEvidence: { locator: 'Spell:90' },
        detail: { effectIndex: 0, effect: 34 }
      }
    ]
  })
  expect(
    relationships(db, { type: 'item', id: '55', relation: 'transforms-into-item' }).links
  ).toMatchObject([{ locator: 'Spell:90' }])
  expect(craftingMaterials(db, { id: '55' })).toMatchObject({
    status: 'unknown',
    issues: [{ code: 'no-indexed-recipe', itemId: '55' }]
  })
})

test('keeps inherited vendor prices and stock provenance while locating the actual seller', () => {
  using db = new DatabaseSync(':memory:')
  const write = createWorldRowWriter(createWriter(db))
  write('item_template', { entry: 55, name: 'Compass', BuyPrice: 350 })
  write('creature_template', { entry: 41, name: 'Traveling Merchant' })
  write('npc_vendor', { entry: 40, item: 55, ExtendedCost: 0, maxcount: 2, incrtime: 30 })
  write('npc_vendor', { entry: 41, item: -40, ExtendedCost: 0 })
  write('creature', { guid: 84, id: 41, map: 1, position_x: 10, position_y: 20, position_z: 30 })

  const args = { id: '55', method: 'all', limit: 1 } as const
  const first = itemSources(db, args)
  expect(first.sources.map(({ owner }) => owner.id)).toEqual(['40'])
  expect(first.nextCursor).toBeDefined()
  const second = itemSources(db, { ...args, cursor: first.nextCursor })
  expect(second.nextCursor).toBeUndefined()
  expect(second.sources).toMatchObject([
    {
      owner: { id: '41', name: 'Traveling Merchant' },
      ownerEvidence: {
        source: 'tdb:npc_vendor',
        locator: 'npc_vendor[entry=40,item=55,ExtendedCost=0]'
      },
      detail: {
        stockId: '40:55:0',
        stockOwnerId: '40',
        stockPath: [
          {
            fromId: '41',
            toId: '40',
            source: 'tdb:npc_vendor',
            locator: 'npc_vendor[entry=41,item=-40,ExtendedCost=0]'
          }
        ],
        maxCount: 2,
        restockSeconds: 30
      },
      price: { moneyCopper: 350, extendedCostId: 0 },
      location: { spawnCount: 1, spawns: [{ spawnId: '84', world: { x: 10, y: 20, z: 30 } }] }
    }
  ])
})

test('filters trainer lessons by learned spell, rank text, or cast spell', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const write = createWorldRowWriter(writer)
  write('creature_template', { entry: 40, name: 'Trainer' })
  write('creature_template', { entry: 41, name: 'Visitor' })
  write('trainer', { Id: 7 })
  write('creature_default_trainer', { CreatureId: 40, TrainerId: 7 })
  write('trainer_spell', { TrainerId: 7, SpellId: 777, ReqSkillLine: 393, MoneyCost: 10 })
  write('trainer_spell', { TrainerId: 7, SpellId: 99 })
  write('trainer_spell', { TrainerId: 7, SpellId: 999 })
  write('trainer_spell', { TrainerId: 7, SpellId: 78 })
  writer.link({
    fromType: 'trainer',
    fromId: '7',
    relation: 'teaches',
    toType: 'trainer-spell',
    toId: '7:888',
    source: 'lessons',
    detail: { locator: 'lessons:8' }
  })
  writer.link({
    fromType: 'trainer-spell',
    fromId: '7:888',
    relation: 'spell',
    toType: 'spell',
    toId: '888',
    source: 'lessons'
  })
  write('spell_ranks', { first_spell_id: 72, rank: 1, spell_id: 72 })
  write('spell_ranks', { first_spell_id: 99, rank: 2, spell_id: 99 })
  for (const [id, name, subtext] of [
    ['72', 'Skinning', 'Apprentice'],
    ['73', 'Skinning Technique', ''],
    ['74', 'Skinning Pet Technique', ''],
    ['78', 'Train Pet', ''],
    ['777', 'Apprentice Skinner', ''],
    ['99', 'Frostbolt', 'Rank 2']
  ]) {
    writer.record({
      type: 'spell',
      id,
      name,
      summary: { NameSubtext_lang: subtext },
      source: 'dbc:Spell.dbc',
      locator: `Spell:${id}`
    })
  }
  for (const [fromId, toId, effect] of [
    ['777', '72', 57],
    ['777', '72', 36],
    ['777', '73', 36],
    ['777', '72', 36],
    ['777', '74', 57],
    ['78', '74', 57]
  ] as const) {
    writer.link({
      fromType: 'spell',
      fromId,
      relation: 'learns-spell',
      toType: 'spell',
      toId,
      source: 'dbc:Spell.dbc',
      detail: { effect }
    })
  }

  const first = trainerSpells(db, { id: '40', query: ' Skinning ', limit: 1 })
  expect(first).toMatchObject({
    status: 'known',
    npc: { id: '40', name: 'Trainer' },
    spells: [
      {
        spell: { id: '72', name: 'Skinning' },
        rank: 'Apprentice',
        rankNumber: 1,
        rankEvidence: { source: 'tdb:spell_ranks' },
        lesson: {
          id: '7:777',
          trainerId: '7',
          castSpell: { id: '777', name: 'Apprentice Skinner' },
          source: 'tdb:trainer_spell',
          locator: 'trainer_spell[TrainerId=7,SpellId=777]',
          requirements: { MoneyCost: 10, ReqSkillLine: 393 }
        },
        learns: { source: 'dbc:Spell.dbc', locator: 'Spell:777' },
        assignment: { source: 'tdb:creature_default_trainer' }
      }
    ]
  })
  expect(first.nextCursor).toBeDefined()
  const second = trainerSpells(db, { id: '40', query: 'SKINNING', cursor: first.nextCursor })
  expect(second.spells.map(({ spell }) => spell.id)).toEqual(['73'])
  expect(second.nextCursor).toBeUndefined()
  expect(() =>
    trainerSpells(db, { id: '40', query: 'Frostbolt', cursor: first.nextCursor })
  ).toThrow(/invalid cursor/i)
  expect(trainerSpells(db, { id: '40', query: '72' }).spells.map(({ spell }) => spell.id)).toEqual([
    '72'
  ])
  expect(trainerSpells(db, { id: '40', query: '777' }).spells.map(({ spell }) => spell.id)).toEqual(
    ['72', '73']
  )
  expect(
    trainerSpells(db, { id: '40', query: 'apprentice skinner' }).spells.map(({ spell }) => spell.id)
  ).toEqual(['72', '73'])
  expect(trainerSpells(db, { id: '40', query: 'frostbolt rank 2' }).spells).toMatchObject([
    {
      spell: { id: '99', name: 'Frostbolt' },
      rank: 'Rank 2',
      rankNumber: 2,
      lesson: { castSpell: { id: '99' } }
    }
  ])
  expect(trainerSpells(db, { id: '40', query: '78' }).spells).toMatchObject([
    { spell: { id: '78', name: 'Train Pet' }, lesson: { castSpell: { id: '78' } } }
  ])
  expect(trainerSpells(db, { id: '40', query: '74' }).spells).toEqual([])
  expect(trainerSpells(db, { id: '40', query: '999' }).spells).toMatchObject([
    { spell: { id: '999', name: null, evidence: null }, lesson: { id: '7:999' } }
  ])
  expect(trainerSpells(db, { id: '40', query: '888' }).spells).toMatchObject([
    {
      spell: { id: '888', evidence: null },
      lesson: { id: '7:888', source: 'lessons', locator: 'lessons:8', requirements: {} }
    }
  ])
  expect(trainerSpells(db, { id: '40', query: 'Missing lesson' })).toMatchObject({
    status: 'unknown',
    spells: []
  })
  expect(trainerSpells(db, { id: '41' })).toMatchObject({ status: 'unknown', spells: [] })
  expect(trainerSpells(db, { id: '41', query: 'Skinning' })).toMatchObject({
    status: 'unknown',
    spells: []
  })
  expect(trainerSpells(db, { id: '404' })).toMatchObject({ status: 'missing-entity', spells: [] })
})
