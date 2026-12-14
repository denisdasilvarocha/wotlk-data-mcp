import { itemSources } from '../src/services.ts'
import { createWriter } from '../src/storage.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

test('pages past unowned entries and follows every branch of a shared loot reference', () => {
  using db = new DatabaseSync(':memory:')
  const write = createWorldRowWriter(createWriter(db))
  write('item_template', { entry: 42, name: 'Cloth' })
  for (let entry = 1; entry <= 12; entry++) {
    write('reference_loot_template', { Entry: entry, Item: 42 })
  }
  for (let entry = 1; entry <= 14; entry++) {
    write('creature_loot_template', { Entry: entry, Item: 1, Reference: 12 })
    if (entry === 1 || entry > 10) {
      write('creature_template', { entry, name: 'Keeper', lootid: entry })
    }
  }
  write('item_loot_template', { Entry: 99, Item: 42 })

  const complete = itemSources(db, { id: '42' })
  expect(complete.sources.map(({ owner }) => owner.id)).toEqual(['1', '11', '12', '13', '14', '99'])
  let cursor: string | undefined
  for (const [index, source] of complete.sources.entries()) {
    const page = itemSources(db, { id: '42', cursor, limit: 1 })
    expect(page.sources).toEqual([source])
    expect(Boolean(page.nextCursor)).toBe(index < complete.sources.length - 1)
    cursor = page.nextCursor
  }
})
