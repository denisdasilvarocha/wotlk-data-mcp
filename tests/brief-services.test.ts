import {
  briefLessons,
  briefLinks,
  briefMaterials,
  briefSources
} from '../src/agent-views/brief-services.ts'
import { relationships } from '../src/query.ts'
import { itemSources, trainerSpells } from '../src/services.ts'
import { createWriter } from '../src/storage.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

test('brief links preserve counts, missing targets, cursors and typo suggestions', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const spell = {
    type: 'spell',
    id: '1',
    name: 'Smelt',
    source: 'dbc:Spell.dbc',
    locator: 'Spell:1'
  }
  writer.record(spell)
  writer.record({ type: 'item', id: '2', name: 'Copper', source: 'items', locator: 'item:2' })
  for (const toId of ['2', '3']) {
    writer.link({
      fromType: spell.type,
      fromId: spell.id,
      toType: 'item',
      toId,
      relation: 'reagent',
      source: spell.source,
      detail: { count: 2 }
    })
  }
  const args = { type: spell.type, id: spell.id, relation: 'reagent', limit: 1 }
  const { nextCursor } = relationships(db, args)
  expect(nextCursor).toBeDefined()
  expect(briefLinks(db, args)).toMatchObject({
    nextCursor,
    links: [
      {
        id: '2',
        name: 'Copper',
        direction: 'outgoing',
        count: 2,
        source: spell.source,
        locator: spell.locator
      }
    ]
  })
  expect(briefLinks(db, { ...args, cursor: nextCursor })).toMatchObject({
    links: [{ id: '3', available: false }]
  })
  expect(briefLinks(db, { ...args, relation: 'raegent' })).toMatchObject({
    suggestions: { relation: ['reagent'] }
  })
})

test('brief lessons keep both rank and lesson evidence', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const write = createWorldRowWriter(writer)
  write('creature_template', { entry: 40, name: 'Trainer' })
  write('trainer', { Id: 7 })
  write('creature_default_trainer', { CreatureId: 40, TrainerId: 7 })
  write('trainer_spell', { TrainerId: 7, SpellId: 99, MoneyCost: 30 })
  write('spell_ranks', { first_spell_id: 99, rank: 2, spell_id: 99 })
  writer.record({
    type: 'spell',
    id: '99',
    name: 'Frostbolt',
    source: 'spells',
    locator: 's:99',
    summary: { NameSubtext_lang: 'Rank 2' }
  })
  const args = { id: '40', query: 'Frostbolt' }
  const [detail] = trainerSpells(db, args).spells
  expect(briefLessons(db, args)).toMatchObject({
    status: 'known',
    spells: [
      {
        id: '99',
        name: 'Frostbolt',
        rank: 'Rank 2',
        rankNumber: 2,
        rankEvidence: detail.rankEvidence,
        source: detail.lesson.source,
        locator: detail.lesson.locator
      }
    ]
  })
})

test('brief prices include stack size and distinguish extended costs', () => {
  using db = new DatabaseSync(':memory:')
  const write = createWorldRowWriter(createWriter(db))
  write('item_template', { entry: 55, name: 'Compass', BuyPrice: 350, BuyCount: 2, FlagsExtra: 0 })
  write('creature_template', { entry: 40, name: 'Vendor' })
  write('npc_vendor', { entry: 40, item: 55, ExtendedCost: 0 })
  write('npc_vendor', { entry: 40, item: 55, ExtendedCost: 3 })
  expect(briefSources(db, { id: '55', method: 'vendor' })).toMatchObject({
    coverage: { status: 'partial' },
    sources: [
      { owner: { name: 'Vendor' }, source: 'tdb:npc_vendor', moneyCopper: 350, buyCount: 2 },
      { owner: { id: '40' }, moneyCopper: 0, extendedCostId: 3 }
    ]
  })
})

test('brief loot preserves variant and drop evidence', () => {
  using db = new DatabaseSync(':memory:')
  const write = createWorldRowWriter(createWriter(db))
  write('item_template', { entry: 55, name: 'Compass' })
  write('creature_template', { entry: 40, name: 'Keeper', difficulty_entry_2: 41 })
  write('creature_template', { entry: 41, name: 'Keeper (2)', lootid: 500 })
  write('creature_loot_template', { Entry: 500, Item: 55, QuestRequired: 1, Reference: 0 })
  const args = { id: '55' }
  const [detail] = itemSources(db, args).sources
  expect(briefSources(db, args)).toMatchObject({
    sources: [
      {
        owner: { id: '41' },
        baseNpc: { id: '40' },
        difficulty: detail.difficulty,
        path: [
          { source: detail.path[0].source, locator: detail.path[0].locator, questRequired: true }
        ]
      }
    ]
  })
})

test('brief materials keep blockers and avoid implying an empty plan is complete', () => {
  using db = new DatabaseSync(':memory:')
  const write = createWorldRowWriter(createWriter(db))
  write('item_template', { entry: 55, name: 'Compass' })
  expect(briefMaterials(db, { id: '55' })).toMatchObject({
    status: 'unknown',
    shoppingList: [],
    issues: [{ code: 'no-indexed-recipe', itemId: '55' }]
  })
})

test('brief materials keep total demand and recipe evidence', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const write = createWorldRowWriter(writer)
  write('item_template', { entry: 55, name: 'Compass' })
  write('item_template', { entry: 56, name: 'Needle' })
  writer.record({
    type: 'spell',
    id: '90',
    name: 'Make compass',
    source: 'dbc',
    locator: 'Spell:90',
    detail: {
      Effect: [24],
      EffectItemType: [55],
      EffectDieSides: [1],
      EffectBasePoints: [0],
      EffectRealPointsPerLevel: [0],
      EffectPointsPerCombo: [0],
      Reagent: [56],
      ReagentCount: [2]
    }
  })
  for (const [fromType, relation, toType, toId] of [
    ['spell', 'creates-item', 'item', '55'],
    ['skill-line-ability', 'spell', 'spell', '90'],
    ['skill-line-ability', 'skill-line', 'skill-line', '202']
  ]) {
    writer.link({ fromType, fromId: '90', relation, toType, toId, source: 'dbc' })
  }
  expect(briefMaterials(db, { id: '55', quantity: 3 })).toMatchObject({
    status: 'complete',
    shoppingList: [{ item: { id: '56' }, quantity: 6 }],
    recipes: [{ id: '90', casts: 3, source: 'dbc', locator: 'Spell:90' }]
  })
})
