import { search } from '../src/query.ts'
import { buildSearchIndex, createWriter } from '../src/storage.ts'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vite-plus/test'

import type { SearchArgs, SearchResult } from '../src/query.ts'

function pages(db: DatabaseSync, args: SearchArgs): SearchResult[] {
  const results = [search(db, args)]
  let cursor = results[0].nextCursor
  while (cursor && results.length < 10) {
    const page = search(db, { ...args, cursor })
    results.push(page)
    cursor = page.nextCursor
  }
  expect(cursor).toBeUndefined()
  return results
}

describe('indexed search', () => {
  it('preserves scan results and cursors across exact, prefix and tied substring pages', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    for (const [type, id, name] of [
      ['spell', '3', 'Thunderbolt'],
      ['spell', '2', 'Frostbolt'],
      ['spell', '10', 'Frostbolt'],
      ['item', '4', 'Frostbolt'],
      ['spell', '5', 'Firebolt'],
      ['item', '6', 'Bolt of Cloth'],
      ['spell', '7', 'Bolt']
    ]) {
      writer.record({ type, id, name, source: 'test', locator: id })
    }

    const args = { query: 'bolt', limit: 2 }
    const scanned = pages(db, args)
    expect(scanned.map(({ records }) => records.map(({ id }) => id))).toEqual([
      ['7', '6'],
      ['5', '4'],
      ['10', '2'],
      ['3']
    ])
    buildSearchIndex(db)
    expect(pages(db, args)).toEqual(scanned)
  })

  it('prioritizes symbolic IDs with apostrophes without repeating name matches', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    for (const [id, name] of [
      ['1', "King's"],
      ['King’s', 'Old King’s'],
      ["King's", "King's Ring"],
      ['2', "Old King's"]
    ]) {
      writer.record({ type: 'item', id, name, source: 'test', locator: id })
    }
    buildSearchIndex(db)
    const results = pages(db, { query: 'king’s', limit: 1 })
    expect(results.map(({ records }) => records[0].id)).toEqual(['1', "King's", 'King’s', '2'])
  })

  it('pages mixed apostrophes in name order and keeps pattern characters literal', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    for (const [id, name] of [
      ['1', 'A’dal‘s Gift?'],
      ['2', "A'dal’s Gift?"],
      ['3', "A'dal's Gift?"],
      ['4', "A'dal's Gifts"],
      ['5', 'A‘dal’s Gift? Box'],
      ['6', 'A‘dal’s Gift? Box’s Key']
    ]) {
      writer.record({
        type: 'item',
        id,
        name,
        source: 'test',
        locator: id,
        summary: { quality: 4 }
      })
    }
    const args = { query: "A'dal's Gift?", filters: { quality: 4 }, limit: 1 }
    const exact = pages(db, { ...args, match: 'exact' })
    expect(exact.map(({ records }) => records[0].id)).toEqual(['3', '2', '1'])
    buildSearchIndex(db)
    expect(pages(db, { ...args, query: 'A‘dal’s Gift?', match: 'exact' })).toEqual(exact)
    const prefix = pages(db, { ...args, match: 'prefix' })
    expect(prefix.map(({ records }) => records[0].id)).toEqual(['3', '2', '5', '6', '1'])
    const key = search(db, { ...args, query: "A'dal's Gift? Box's Key", match: 'exact' })
    expect(key.records.map(({ id }) => id)).toEqual(['6'])
  })

  it('applies filters to spelling suggestions and preserves the display name', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    for (const rank of [1, 2]) {
      writer.record({
        type: 'spell',
        id: String(rank),
        name: 'Frostbolt',
        source: 'test',
        locator: String(rank),
        summary: { NameSubtext_lang: `Rank ${rank}` }
      })
    }
    buildSearchIndex(db)
    const result = search(db, { query: 'frotsbolt', filters: { spellRank: 2 } })
    expect(result.records).toEqual([])
    expect(result.suggestions?.records).toEqual([{ type: 'spell', id: '2', name: 'Frostbolt' }])
  })
})

it('preserves filtered spell pages when many earlier name matches belong to other types', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  for (const type of ['item', 'spell']) {
    for (let i = 1; i <= 8; i++) {
      writer.record({
        type,
        id: String(i),
        name: `Frostbolt ${i}`,
        source: 'test',
        locator: `${type}:${i}`,
        summary: { NameSubtext_lang: `Rank ${(i % 2) + 1}` }
      })
    }
  }
  const args = { query: 'bolt', filters: { spellRank: 1 }, limit: 2 }
  const scan = pages(db, args)
  expect(scan.flatMap((page) => page.records.map((row) => row.id))).toEqual(['2', '4', '6', '8'])
  buildSearchIndex(db)
  expect(pages(db, args)).toEqual(scan)
})
