import { craftingMaterials } from '../src/crafting.ts'
import { createWriter } from '../src/storage.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

interface Fixture {
  recipe(
    this: void,
    id: number,
    output: number,
    inputs: [number, number][],
    fields?: Record<string, unknown>,
    skill?: number
  ): void
  link(
    this: void,
    fromType: string,
    from: number,
    relation: string,
    toType: string,
    to: number
  ): void
}

function fixture(db: DatabaseSync, items: number[]): Fixture {
  const writer = createWriter(db)
  for (const id of items) {
    writer.record({
      type: 'item',
      id: String(id),
      name: `item ${id}`,
      source: 'items',
      locator: `item:${id}`,
      detail: { stackable: 20 }
    })
  }
  function link(
    fromType: string,
    from: number,
    relation: string,
    toType: string,
    to: number
  ): void {
    writer.link({
      fromType,
      fromId: String(from),
      relation,
      toType,
      toId: String(to),
      source: 'dbc'
    })
  }
  function recipe(
    id: number,
    output: number,
    inputs: [number, number][],
    fields: Record<string, unknown> = {},
    skill = 197
  ): void {
    writer.record({
      type: 'spell',
      id: String(id),
      name: `recipe ${id}`,
      source: 'spells',
      locator: `spell:${id}`,
      detail: {
        Effect: [24, 0, 0],
        EffectItemType: [output, 0, 0],
        EffectDieSides: [1, 0, 0],
        EffectBasePoints: [0, 0, 0],
        EffectRealPointsPerLevel: [0, 0, 0],
        EffectPointsPerCombo: [0, 0, 0],
        Reagent: inputs.map(([item]) => item),
        ReagentCount: inputs.map(([, n]) => n),
        ...fields
      }
    })
    link('spell', id, 'creates-item', 'item', output)
    link('skill-line-ability', id, 'spell', 'spell', id)
    link('skill-line-ability', id, 'skill-line', 'skill-line', skill)
  }
  return { recipe, link }
}

test('expands two Frostweave Bags from scratch even if an intermediate bolt is sold', () => {
  using db = new DatabaseSync(':memory:')
  const { recipe, link } = fixture(db, [41599, 41511, 38426, 41510, 34054, 33470])
  recipe(56007, 41599, [
    [41511, 6],
    [38426, 2]
  ])
  recipe(55900, 41511, [
    [41510, 2],
    [34054, 2]
  ])
  recipe(55899, 41510, [[33470, 5]])
  link('npc', 1, 'sells', 'item', 41510)
  recipe(2, 34054, [[41599, 1]], {}, 237) // Not a profession recipe.
  const result = craftingMaterials(db, { id: '41599', quantity: 2 })
  expect(result.status).toBe('complete')
  expect(
    Object.fromEntries(result.shoppingList.map(({ item, quantity }) => [item.id, quantity]))
  ).toEqual({
    33470: 120,
    34054: 24,
    38426: 4
  })
  expect(result.crafts.map(({ spell, casts }) => [spell.id, casts])).toEqual([
    ['55899', 24],
    ['55900', 12],
    ['56007', 2]
  ])
  expect(result.crafts[2]).toMatchObject({
    item: { id: '41599', source: 'items', locator: 'item:41599' },
    spell: { id: '56007', source: 'spells', locator: 'spell:56007' },
    requiredQuantity: 2,
    yieldPerCraft: 1,
    producedQuantity: 2,
    inputs: [
      { item: { id: '41511' }, perCraft: 6, quantity: 12 },
      { item: { id: '38426' }, perCraft: 2, quantity: 4 }
    ]
  })
})

test('pools repeated slots and shared intermediate demand before rounding and exposes surplus', () => {
  using db = new DatabaseSync(':memory:')
  const { recipe } = fixture(db, [1, 2, 3, 4, 5])
  recipe(10, 1, [
    [2, 1],
    [3, 1],
    [5, 1]
  ])
  recipe(11, 2, [
    [4, 1],
    [4, 1]
  ])
  recipe(12, 3, [[4, 2]])
  recipe(13, 4, [[5, 7]], { EffectBasePoints: [4] })
  const result = craftingMaterials(db, { id: '1' })
  expect(result.shoppingList).toMatchObject([{ item: { id: '5' }, quantity: 8 }])
  expect(result.crafts[0]).toMatchObject({
    requiredQuantity: 4,
    yieldPerCraft: 5,
    casts: 1,
    producedQuantity: 5
  })
  expect(result.crafts.find(({ item }) => item.id === '2')?.inputs).toMatchObject([
    { perCraft: 2, quantity: 2 }
  ])
})

test('lists candidate spell evidence instead of choosing, accepts a choice or a purchase', () => {
  using db = new DatabaseSync(':memory:')
  const { recipe } = fixture(db, [1, 2, 3])
  recipe(10, 1, [[2, 2]])
  recipe(11, 2, [[3, 5]])
  recipe(12, 2, [[3, 1]])
  expect(craftingMaterials(db, { id: '1' })).toMatchObject({
    status: 'incomplete',
    crafts: [],
    shoppingList: [],
    issues: [
      {
        code: 'alternate-recipes',
        itemId: '2',
        spells: [
          { id: '11', source: 'spells', locator: 'spell:11' },
          { id: '12', source: 'spells', locator: 'spell:12' }
        ]
      }
    ]
  })
  expect(craftingMaterials(db, { id: '1', recipeChoices: { 2: '12' } }).shoppingList).toMatchObject(
    [{ item: { id: '3' }, quantity: 2 }]
  )
  expect(craftingMaterials(db, { id: '1', recipeChoices: { 2: '999' } }).issues[0].code).toBe(
    'invalid-recipe-choice'
  )
  expect(craftingMaterials(db, { id: '1', buyItemIds: ['2'] }).shoppingList).toMatchObject([
    { item: { id: '2' }, quantity: 2 }
  ])
})

test('rejects cycles, distinguishes missing entities and no documented recipe', () => {
  using db = new DatabaseSync(':memory:')
  const { recipe } = fixture(db, [1, 2, 3, 4])
  recipe(10, 1, [[2, 1]])
  recipe(11, 2, [[1, 1]])
  recipe(12, 3, [[999, 1]])
  expect(craftingMaterials(db, { id: '1' })).toMatchObject({
    status: 'incomplete',
    issues: [{ code: 'cycle', path: ['1', '2', '1'] }],
    shoppingList: []
  })
  expect(craftingMaterials(db, { id: '3' })).toMatchObject({
    status: 'incomplete',
    issues: [{ code: 'missing-item', itemId: '999' }],
    shoppingList: []
  })
  expect(craftingMaterials(db, { id: '4' }).status).toBe('unknown')
  expect(craftingMaterials(db, { id: '999' }).status).toBe('missing-entity')
})

test.each([
  [{ EffectDieSides: [2] }, 'variable-yield'],
  [{ EffectRealPointsPerLevel: [1] }, 'variable-yield'],
  [{ EffectBasePoints: [] }, 'unknown-yield'],
  [{ Effect: [24, 24], EffectItemType: [1, 3] }, 'unknown-yield'],
  [{ Effect: [53] }, 'unknown-yield'],
  [{ ReagentCount: [] }, 'unknown-reagents'],
  [{ ReagentCount: [-1] }, 'unknown-reagents']
] as const)(
  'does not invent totals for incomplete or variable spell evidence %j',
  (fields, code) => {
    using db = new DatabaseSync(':memory:')
    fixture(db, [1, 2]).recipe(10, 1, [[2, 1]], fields)
    expect(craftingMaterials(db, { id: '1' })).toMatchObject({
      status: 'incomplete',
      crafts: [],
      shoppingList: [],
      issues: [{ code, spells: [{ id: '10', locator: 'spell:10' }] }]
    })
  }
)

test('zero-sided dice add no roll, and item stack size caps fixed batch output', () => {
  using db = new DatabaseSync(':memory:')
  const { recipe } = fixture(db, [1, 2, 3])
  recipe(10, 1, [[2, 1]], { EffectDieSides: [0], EffectBasePoints: [2] })
  recipe(11, 2, [[3, 1]], { EffectDieSides: [1], EffectBasePoints: [20] })
  expect(craftingMaterials(db, { id: '1', quantity: 5 }).crafts).toMatchObject([
    { yieldPerCraft: 20, casts: 1, requiredQuantity: 3 },
    { yieldPerCraft: 2, casts: 3, requiredQuantity: 5 }
  ])
})

test('rejects unsafe quantities and drops all totals on cumulative overflow', () => {
  using db = new DatabaseSync(':memory:')
  const { recipe } = fixture(db, [1, 2, 3])
  recipe(10, 1, [
    [2, 1],
    [3, 1]
  ])
  recipe(11, 2, [[3, 1]])
  expect(craftingMaterials(db, { id: '1', quantity: Number.MAX_SAFE_INTEGER })).toMatchObject({
    status: 'incomplete',
    shoppingList: [],
    crafts: [],
    issues: [{ code: 'quantity-overflow', itemId: '3' }]
  })
  for (const quantity of [0, -1, 0.1, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => craftingMaterials(db, { id: '1', quantity })).toThrow(RangeError)
  }
})

test('never treats nine reagents as the full cost of clicking a tenth Crystallized Fire', () => {
  using db = new DatabaseSync(':memory:')
  const { recipe, link } = fixture(db, [37702, 36860, 35625])
  recipe(49244, 36860, [[37702, 9]], {}, 0)
  const castSpell =
    db.prepare(`INSERT INTO links (from_type, from_id, relation, to_type, to_id, source, detail)
    VALUES ('item', '37702', 'spell', 'spell', ?, 'items', ?)`)
  castSpell.run('49244', JSON.stringify({ slot: 1, trigger: 0, charges: -1 }))
  recipe(53773, 36860, [[35625, 1]], {}, 171)
  castSpell.run('53773', JSON.stringify({ slot: 2, trigger: 6, charges: -1 }))
  expect(craftingMaterials(db, { id: '36860' }).shoppingList).toMatchObject([
    { item: { id: '35625' }, quantity: 1 }
  ])
  const args = { id: '36860', recipeChoices: { 36860: '49244' } }
  expect(craftingMaterials(db, args)).toMatchObject({
    status: 'incomplete',
    shoppingList: [],
    issues: [{ code: 'invalid-recipe-choice' }]
  })
  // A skill-line edge alone cannot prove that the casting item is free.
  link('skill-line-ability', 49244, 'skill-line', 'skill-line', 171)
  expect(craftingMaterials(db, args)).toMatchObject({
    status: 'incomplete',
    shoppingList: [],
    issues: [{ code: 'consumed-cast-item', castItemId: '37702' }]
  })
})

test('distinguishes a broken spell reference from a shopping-list leaf', () => {
  using db = new DatabaseSync(':memory:')
  const { link } = fixture(db, [1])
  link('spell', 10, 'creates-item', 'item', 1)
  link('skill-line-ability', 20, 'spell', 'spell', 10)
  link('skill-line-ability', 20, 'skill-line', 'skill-line', 197)
  expect(craftingMaterials(db, { id: '1' })).toMatchObject({
    status: 'incomplete',
    shoppingList: [],
    issues: [{ code: 'missing-spell-evidence', spellId: '10' }]
  })
})

test('uses explicit recipe choices despite missing evidence for another candidate', () => {
  using db = new DatabaseSync(':memory:')
  const { link, recipe } = fixture(db, [1, 2])
  link('spell', 10, 'creates-item', 'item', 1)
  link('skill-line-ability', 10, 'spell', 'spell', 10)
  link('skill-line-ability', 10, 'skill-line', 'skill-line', 197)
  recipe(11, 1, [[2, 3]])

  expect(craftingMaterials(db, { id: '1' }).issues).toEqual([
    { code: 'missing-spell-evidence', itemId: '1', spellId: '10' }
  ])
  expect(craftingMaterials(db, { id: '1', recipeChoices: { 1: '11' } })).toMatchObject({
    status: 'complete',
    crafts: [{ spell: { id: '11' } }],
    shoppingList: [{ item: { id: '2' }, quantity: 3 }]
  })
  expect(craftingMaterials(db, { id: '1', recipeChoices: { 1: '10' } }).issues).toEqual([
    { code: 'missing-spell-evidence', itemId: '1', spellId: '10' }
  ])
  expect(craftingMaterials(db, { id: '1', recipeChoices: { 1: '99' } }).issues).toMatchObject([
    { code: 'invalid-recipe-choice', itemId: '1', spells: [{ id: '11' }] }
  ])
})

test('bounded expansion reports an incomplete plan, not a truncated total', () => {
  using db = new DatabaseSync(':memory:')
  const ids = Array.from({ length: 257 }, (_, i) => i + 1)
  const { recipe } = fixture(db, ids)
  for (let id = 1; id < 257; id++) {
    recipe(id, id, [[id + 1, 1]])
  }
  expect(craftingMaterials(db, { id: '1' })).toMatchObject({
    status: 'incomplete',
    crafts: [],
    shoppingList: [],
    issues: [{ code: 'expansion-limit', itemId: '257' }]
  })
  expect(() => craftingMaterials(db, { id: '1', buyItemIds: ids.map(String) })).toThrow(RangeError)
})
