import { writeDbcLinks } from '../src/dbc-links.ts'
import { expect, test } from 'vite-plus/test'

import type { CatalogLink, CatalogRecord } from '../src/catalog-types.ts'
import type { DbcFields } from '../src/dbc-links.ts'

function spell(
  fields: DbcFields,
  properties?: Map<number, DbcFields>
): {
  links: CatalogLink[]
  records: CatalogRecord[]
} {
  const links: CatalogLink[] = []
  const records: CatalogRecord[] = []
  writeDbcLinks(
    'Spell',
    '42',
    fields,
    'dbc',
    {
      link(link): void {
        links.push(link)
      },
      record(record): void {
        records.push(record)
      },
      source(): void {
        throw new Error('Unexpected source')
      }
    },
    properties
  )
  return { links, records }
}

test('retains the original slots, counts and conditions of spell ingredients and products', () => {
  const { links } = spell({
    Reagent: [0, 7],
    ReagentCount: [0, 3],
    Totem: [8],
    Effect: [24, 53, 34],
    EffectItemType: [9, 10, 11],
    EffectMiscValue: [0, 12, 0]
  })
  expect(links).toMatchObject([
    { relation: 'reagent', toId: '7', detail: { slot: 2, count: 3 } },
    { relation: 'requires-tool-item', toId: '8', detail: { slot: 1 } },
    { relation: 'creates-item', toId: '9', detail: { effectIndex: 0 } },
    { relation: 'applies-enchant', toId: '12' },
    { relation: 'creates-item', toId: '10', detail: { condition: 'when cast on vellum' } },
    { relation: 'transforms-into-item', toId: '11' }
  ])
})

test('excludes random loot from guaranteed crafting and distinguishes learned spells', () => {
  const fields = { Effect: [157, 36, 6], EffectTriggerSpell: [0, 12, 13], EffectItemType: [14] }
  expect(spell(fields).links[0]).toMatchObject({ relation: 'creates-item', toId: '14' })
  expect(spell({ ...fields, RequiredTotemCategoryID: [1] }).links).toMatchObject([
    { relation: 'learns-spell', toId: '12' },
    { relation: 'effect-trigger-spell', toId: '13' }
  ])
})

test('combines multiple pet effects and keeps a mount even without a creature ID', () => {
  const { records, links } = spell({
    Name_lang: '  Summon  ',
    Effect: [56, 153, 6],
    EffectMiscValue: [20, 21, 0],
    EffectAura: [0, 0, 78]
  })
  expect(records).toMatchObject([
    {
      type: 'pet',
      id: '42',
      name: 'Summon',
      source: 'dbc',
      locator: 'Spell.dbc#ID=42',
      detail: {
        classification: [
          { creatureId: '20', reason: 'SPELL_EFFECT_SUMMON_PET' },
          { creatureId: '21', reason: 'SPELL_EFFECT_CREATE_TAMED_PET' }
        ]
      }
    },
    { type: 'mount', detail: { classification: [{ creatureId: null, effectIndex: 2 }] } }
  ])
  expect(links.filter((link) => link.relation === 'creature')).toMatchObject([
    { fromType: 'pet', toId: '20', detail: { effectIndex: 0 } },
    { fromType: 'pet', toId: '21', detail: { effectIndex: 1 } }
  ])
})

test('distinguishes companions, guardians and vehicles by summon properties', () => {
  const { records, links } = spell(
    {
      Effect: [28, 28, 28],
      EffectMiscValue: [10, 11, 12],
      EffectMiscValueB: [1, 2, 3]
    },
    new Map([
      [1, { Control: 0, Title: 5, Flags: 0 }],
      [2, { Control: 0, Title: 5, Flags: 512 }],
      [3, { Control: 4, Title: 0, Flags: 0 }]
    ])
  )
  expect(records).toMatchObject([
    {
      type: 'companion',
      name: 'Spell 42',
      detail: { classification: [{ summonPropertiesId: 1, creatureId: '10' }] }
    }
  ])
  expect(links.filter((link) => link.relation === 'summons-vehicle-creature')).toMatchObject([
    { toId: '12', detail: { summonPropertiesId: 3, effectIndex: 2 } }
  ])
  expect(links.filter((link) => link.relation === 'summons-creature')).toHaveLength(3)
})
