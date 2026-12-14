import { readRecord } from '../src/agent-views/records.ts'
import { lookupSchema } from '../src/lookup/schema.ts'
import { search } from '../src/query.ts'
import { createLookup } from '../src/server.ts'
import { createWriter } from '../src/storage.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

const spell = { type: 'spell', id: '133' }
const fireball = {
  ...spell,
  name: 'Fireball',
  source: 'dbc:Spell.dbc',
  locator: 'row=66',
  summary: { NameSubtext_lang: 'Rank 1', SchoolMask: 4, SpellLevel: 1 },
  detail: { DurationIndex: 0, Effect: [2, 6, 0], EffectAura: [0, 3, 0] }
}
const lua = { type: 'lua-function', id: 'GetSpellInfo' }

test('one batch returns a ranked spell with effects and its Lua lookup signature', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  writer.record(fireball)
  writer.record({
    ...lua,
    name: lua.id,
    source: 'docs',
    locator: '/2',
    detail: { signature: 'GetSpellInfo(id)' }
  })
  const { requests } = lookupSchema.parse({
    requests: [
      {
        op: 'search',
        types: ['spell'],
        query: 'Fireball',
        match: 'exact',
        filters: { spellRank: 1 },
        fields: ['id', 'rank', 'effects']
      },
      { op: 'record', ...lua, fields: ['signature', 'source', 'locator'] },
      { op: 'record', ...spell }
    ]
  })
  const results = requests.map(createLookup(db))
  expect(results[0]).toEqual({
    records: [
      { id: '133', rank: 'Rank 1', effects: ['school damage', 'apply aura (periodic damage)'] }
    ]
  })
  expect(results[1]).toEqual({
    record: { signature: 'GetSpellInfo(id)', source: 'docs', locator: '/2' }
  })
  expect(results[2]).toMatchObject({
    record: {
      ...spell,
      school: 'fire',
      level: 1,
      source: fireball.source,
      locator: fireball.locator
    }
  })
})

test('preserves public output for detailed views after brief lookups', () => {
  using db = new DatabaseSync(':memory:')
  createWriter(db).record(fireball)
  const lookup = createLookup(db)
  const args = { query: 'Fireball', types: ['spell'] }
  const brief = lookup({ op: 'search', ...args, fields: ['name'] }, 0)
  expect(brief).toEqual({ records: [{ name: 'Fireball' }] })
  expect(lookup({ op: 'search', ...args, view: 'detail' }, 1)).toEqual(search(db, args))
  for (const view of ['compact', 'facts', 'full'] as const) {
    expect(lookup({ op: 'record', ...spell, view }, 2)).toEqual(readRecord(db, { ...spell, view }))
  }
  expect(lookup({ op: 'search', ...args, fields: ['name'] }, 3)).toEqual(brief)
})

test('projects ten records per page by default and preserves cursors and zeroes', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  for (let id = 10; id <= 20; id++) {
    writer.record({
      type: 'item',
      id: String(id),
      name: 'Compass',
      source: 'test',
      locator: String(id),
      summary: { quality: 0, itemLevel: 0 }
    })
  }
  const lookup = createLookup(db)
  const args = { types: ['item'], query: 'Compass' }
  const { nextCursor } = search(db, { ...args, limit: 10 })
  expect(nextCursor).toBeDefined()
  const fields = ['id', 'itemLevel', 'quality']
  const first = lookup({ op: 'search', ...args, fields }, 0)
  expect(first).toMatchObject({ nextCursor })
  expect(first).toHaveProperty('records.length', 10)
  expect(lookup({ op: 'search', ...args, fields, cursor: nextCursor }, 1)).toEqual({
    records: [{ id: '20', itemLevel: 0, quality: 'poor' }]
  })
})

test('preserves absence warnings even for a projected value', () => {
  using db = new DatabaseSync(':memory:')
  const key = { type: 'offset', id: 'test' }
  createWriter(db).record({
    ...key,
    name: 'Test',
    source: 'docs',
    locator: 'line 1',
    summary: { value: 'invalid' },
    detail: { note: '**not present**' }
  })
  expect(createLookup(db)({ op: 'record', ...key, fields: ['value'] }, 0)).toEqual({
    record: { availability: 'absent', uncertainty: '**not present**' }
  })
})

test('keeps prepared queries and answers scoped to their catalog', () => {
  using first = new DatabaseSync(':memory:')
  using second = new DatabaseSync(':memory:')
  createWriter(first).record(fireball)
  createWriter(second).record({ ...fireball, name: 'Frostfire', summary: { SchoolMask: 20 } })
  for (const db of [first, second]) {
    const [result] = lookupSchema
      .parse({ requests: [{ op: 'record', ...spell, fields: ['name', 'school'] }] })
      .requests.map(createLookup(db))
    expect(result).toEqual({
      record:
        db === first
          ? { name: 'Fireball', school: 'fire' }
          : { name: 'Frostfire', school: 'fire+frost' }
    })
  }
})

test('rejects invalid batches and identifies incorrect operation arguments', () => {
  using db = new DatabaseSync(':memory:')
  createWriter(db)
  const lookup = createLookup(db)
  expect(() => lookupSchema.parse({ requests: [] })).toThrow(/requests/)
  expect(() =>
    lookupSchema.parse({ requests: Array.from({ length: 21 }, () => ({ op: 'coverage' })) })
  ).toThrow(/requests/)
  expect(() => lookup({ op: 'record', type: 'spell' }, 1)).toThrow(/requests\[1\] record:[\s\S]*id/)
  expect(() => lookup({ op: 'search', type: 'item' }, 2)).toThrow(/type/)
  expect(() => lookup({ op: 'links', ...spell, view: 'shopping' }, 3)).toThrow(/summary/)
  expect(() => lookup({ op: 'search', view: 'detail', fields: ['name'] }, 4)).toThrow(/brief/)
})
