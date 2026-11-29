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
  const second = itemSources(db, { id: '55', limit: 2, cursor: first.nextCursor })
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

  const { sources } = itemSources(db, { id: '55' })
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
  expect(itemSources(db, { id: '56' })).toMatchObject({ item: { name: null }, sources: [] })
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
  write('spell_ranks', { first_spell_id: 72, rank: 1, spell_id: 72 })
  write('spell_ranks', { first_spell_id: 99, rank: 2, spell_id: 99 })
  for (const [id, name, subtext] of [
    ['72', 'Skinning', 'Apprentice'],
    ['73', 'Skinning Technique', ''],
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
  for (const toId of ['72', '73', '72']) {
    writer.link({
      fromType: 'spell',
      fromId: '777',
      relation: 'learns-spell',
      toType: 'spell',
      toId,
      source: 'dbc:Spell.dbc'
    })
  }

  const first = trainerSpells(db, { id: '40', query: ' Skinning ', limit: 1 })
  expect(first).toMatchObject({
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
  expect(trainerSpells(db, { id: '40', query: '999' }).spells).toMatchObject([
    { spell: { id: '999', name: null, evidence: null }, lesson: { id: '7:999' } }
  ])
  expect(trainerSpells(db, { id: '41' }).spells).toEqual([])
})
