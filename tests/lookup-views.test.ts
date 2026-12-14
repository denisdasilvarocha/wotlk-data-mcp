import { createLookup } from '../src/server.ts'
import { createWriter } from '../src/storage.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

const item = { type: 'item', id: '1' }

test('pages individual links while keeping summaries and source overviews unpaged', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  writer.record({ ...item, name: 'Compass', source: 'fixture', locator: '1' })
  for (let id = 1; id <= 11; id++) {
    writer.link({
      fromType: 'item',
      fromId: '1',
      relation: 'requires',
      toType: 'spell',
      toId: String(id),
      source: 'fixture'
    })
  }
  const lookup = createLookup(db)
  for (const view of ['brief', 'list', 'detail'] as const) {
    expect(lookup({ op: 'links', ...item, view }, 0)).toHaveProperty('links.length', 10)
  }
  expect(lookup({ op: 'links', ...item, view: 'summary' }, 0)).toMatchObject({
    groups: [{ relation: 'requires', count: 11 }]
  })
  const overview = { op: 'sources', id: '1', method: 'overview' } as const
  expect(lookup(overview, 0)).toHaveProperty('methods.length', 4)
  expect(() => lookup({ ...overview, limit: 1 }, 0)).toThrow(/paging/)
  expect(lookup({ op: 'sources', id: '1', view: 'detail' }, 0)).toMatchObject({
    item: { evidence: { source: 'fixture', locator: '1' } }
  })
})

test('returns service-specific results for missing data in a batch', () => {
  using db = new DatabaseSync(':memory:')
  createWriter(db)
  const lookup = createLookup(db)
  for (const view of ['brief', 'list', 'detail'] as const) {
    expect(lookup({ op: 'lessons', id: '1', view }, 0)).toMatchObject({
      status: 'missing-entity',
      spells: []
    })
  }
  expect(lookup({ op: 'sources', id: '1' }, 1)).toMatchObject({ sources: [] })
  expect(lookup({ op: 'materials', id: '1' }, 2)).toMatchObject({ shoppingList: [] })
  expect(lookup({ op: 'materials', id: '1', view: 'shopping' }, 3)).toMatchObject({ recipes: [] })
  expect(lookup({ op: 'materials', id: '1', view: 'detail' }, 4)).toMatchObject({ crafts: [] })
  expect(lookup({ op: 'coverage', includeSources: true }, 5)).toMatchObject({ sources: [] })
})

test('reports the batch index and supported views for each invalid request', () => {
  using db = new DatabaseSync(':memory:')
  const lookup = createLookup(db)
  expect(() => lookup({ op: 'record', ...item, view: 'list' }, 0)).toThrow(/\[0\] record: .*facts/)
  expect(() => lookup({ op: 'search', view: 'list' }, 1)).toThrow(/brief or detail/)
  expect(() => lookup({ op: 'lessons', id: '1', view: 'full' }, 2)).toThrow(/list or detail/)
  expect(() => lookup({ op: 'sources', id: '1', view: 'list' }, 3)).toThrow(
    /brief, compact or detail/
  )
  expect(() => lookup({ op: 'materials', id: '1', view: 'list' }, 4)).toThrow(/shopping/)
  expect(() => lookup({ op: 'coverage', view: 'full' }, 5)).toThrow(/coverage=full/)
})

test('leaves the catalog usable after a failed lookup and preserves caller transactions', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const lookup = createLookup(db)
  expect(() => lookup({ op: 'search', cursor: '!' }, 0)).toThrow(/Invalid cursor/)
  db.exec('BEGIN')
  writer.record({ ...item, name: 'Compass', source: 'fixture', locator: '1' })
  expect(lookup({ op: 'record', ...item }, 0)).toMatchObject({ record: { name: 'Compass' } })
  db.exec('ROLLBACK')
  expect(lookup({ op: 'search', types: ['item'], query: 'Compass' }, 0)).toMatchObject({
    records: []
  })
})
