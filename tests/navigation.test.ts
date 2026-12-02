import { coverage, detail, relationships, search } from '../src/query.ts'
import { buildSearchIndex, createWriter } from '../src/storage.ts'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vite-plus/test'

import type { CatalogWriter } from '../src/catalog-types.ts'

function add(writer: CatalogWriter, type: string, id: string, name: string): void {
  writer.record({ type, id, name, source: 'fixture', locator: `${type}:${id}` })
}

describe('catalog navigation', () => {
  it('pages exact name and ID matches, name prefixes, and name substrings in that order', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'item', '1', 'Rune')
    add(writer, 'npc', '1', 'Rune')
    add(writer, 'quest', 'Rune', 'Rune')
    add(writer, 'item', 'Rune', 'Any Name')
    add(writer, 'npc', 'Rune', 'Rune Zed')
    add(writer, 'item', '2', 'Rune Band')
    add(writer, 'item', '3', 'Runestone')
    add(writer, 'item', '4', 'Ancient Rune')
    add(writer, 'item', '5', 'Crystal Rune')
    add(writer, 'item', '6', '1')

    const ids: string[] = []
    let cursor: string | undefined
    for (let index = 0; index < 5; index++) {
      const page = search(db, { query: ' rUnE ', limit: 2, cursor })
      ids.push(...page.records.map(({ type, id }) => `${type}:${id}`))
      cursor = page.nextCursor
    }
    expect(ids).toEqual([
      'item:Rune',
      'item:1',
      'npc:1',
      'quest:Rune',
      'npc:Rune',
      'item:2',
      'item:3',
      'item:4',
      'item:5'
    ])
    expect(cursor).toBeUndefined()

    const exact = search(db, { query: 'Rune', match: 'exact', limit: 2 })
    expect(exact.records.map(({ type }) => type)).toEqual(['item', 'npc'])
    expect(exact.nextCursor).toBeDefined()
    expect(
      search(db, { query: 'Rune', match: 'exact', cursor: exact.nextCursor }).records.map(
        ({ type }) => type
      )
    ).toEqual(['quest'])
    expect(() => search(db, { query: 'Rune', cursor: exact.nextCursor })).toThrow(/cursor/i)
    expect(search(db, { query: '1', match: 'exact' }).records.map(({ id }) => id)).toEqual([
      '1',
      '1'
    ])
  })

  it('uses explicit numeric prefixes for names while keeping numeric ID lookups', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'achievement', '870', '100000 Honorable Kills')
    add(writer, 'achievement', '871', '100000 Other Kills')
    add(writer, 'achievement', '100000', 'A Different Achievement')
    const prefix = { query: '100000', match: 'prefix' as const, types: ['achievement'], limit: 1 }
    const first = search(db, prefix)
    expect(first.records.map(({ id }) => id)).toEqual(['870'])
    expect(first.nextCursor).toBeDefined()
    const second = search(db, { ...prefix, cursor: first.nextCursor })
    expect(second.records.map(({ id }) => id)).toEqual(['871'])
    expect(second.nextCursor).toBeUndefined()
    expect(search(db, { query: '100000' }).records.map(({ id }) => id)).toEqual(['100000'])
  })

  it('shares substring paging between legacy scans and indexed literal matches', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    const query = `"King's[?]*"`
    add(writer, 'item', '1', query)
    add(writer, 'item', '2', `${query} Replica`)
    add(writer, 'item', '3', 'Old "King’s[?]*"')
    add(writer, 'item', '4', 'Rare "King‘s[?]*"')
    add(writer, 'item', '5', 'Old "King’s[XX]*"')
    add(writer, 'npc', '6', `Old ${query}`)
    add(writer, 'item', '7', 'Old 😀?')
    const args = { query, types: ['item'], limit: 1 }
    const exact = search(db, args)
    const prefix = search(db, { ...args, cursor: exact.nextCursor })
    const scanned = search(db, { ...args, cursor: prefix.nextCursor })
    expect([exact, prefix, scanned].map(({ records }) => records[0]?.id)).toEqual(['1', '2', '3'])
    expect(scanned.nextCursor).toBeDefined()

    buildSearchIndex(db)
    expect(search(db, { ...args, cursor: prefix.nextCursor })).toEqual(scanned)
    const last = search(db, { ...args, cursor: scanned.nextCursor })
    expect(last.records.map(({ id }) => id)).toEqual(['4'])
    expect(last.nextCursor).toBeUndefined()
    expect(search(db, { query: '😀?' }).records.map(({ id }) => id)).toEqual(['7'])
  })

  it('treats name characters that are special to SQL patterns as literal text', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'item', '1', 'Rune[?]*')
    add(writer, 'item', '2', 'Rune[?]* Stone')
    add(writer, 'item', '3', 'An Old Rune[?]*')
    add(writer, 'item', '4', 'Rune? Imitation')
    add(writer, 'item', '5', 'Rune* Imitation')

    expect(search(db, { query: 'Rune[?]*' }).records.map(({ id }) => id)).toEqual(['1', '2', '3'])
    expect(search(db, { query: 'Rune[?]*', match: 'prefix' }).records.map(({ id }) => id)).toEqual([
      '1',
      '2'
    ])
  })

  it('matches straight and curly apostrophes and scopes record aliases to their type', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'item', '1', 'King’s Band')
    add(writer, 'item', '2', "King's Band")
    add(writer, 'item', '3', 'Old King’s Band')
    add(writer, 'map', '631', 'Icecrown Citadel')
    const exact = search(db, { query: "King's Band", match: 'exact', limit: 1 })
    expect(exact.records.map(({ id }) => id)).toEqual(['2'])
    expect(
      search(db, { query: 'King’s Band', match: 'exact', cursor: exact.nextCursor }).records.map(
        ({ id }) => id
      )
    ).toEqual(['1'])
    expect(search(db, { query: "King's Band" }).records.map(({ id }) => id)).toEqual([
      '2',
      '1',
      '3'
    ])
    for (const match of ['exact', 'prefix', 'contains'] as const) {
      expect(
        search(db, { query: 'ICC', types: ['maps'], match }).records.map(({ id }) => id)
      ).toEqual(['631'])
      expect(search(db, { query: 'ICC', types: ['item'], match }).records).toEqual([])
    }
  })

  it('suggests nearby records on a miss without replacing matches or leaking other types', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'item', '2', 'Shadowmourne')
    add(writer, 'item', '1', 'Shadowmourne')
    add(writer, 'quest', '3', 'Shadowmorne')
    const miss = search(db, { query: 'Shadowmorne', types: ['item'], match: 'exact' })
    expect(miss.records).toEqual([])
    expect(miss.suggestions?.records).toEqual([
      { type: 'item', id: '1', name: 'Shadowmourne' },
      { type: 'item', id: '2', name: 'Shadowmourne' }
    ])
    expect(search(db, { query: 'Shadowmorne', match: 'exact' }).suggestions).toBeUndefined()
  })

  it('resolves aliases and separates known coverage gaps from unrecognized types', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'npc', '1', 'Malygos')
    add(writer, 'game-object', '1', 'Orb')
    writer.source({
      id: 'client',
      revision: 'fixture',
      build: 12340,
      input: 'client DBC',
      sha256: 'checksum',
      redistribution: 'local',
      purpose: 'test fixture',
      status: 'missing',
      rows: 0,
      types: ['item']
    })

    expect(detail(db, { type: 'Creatures', id: '1' }).record?.type).toBe('npc')
    expect(
      search(db, { query: 'Orb', types: ['GameObject', 'game_objects'] }).records
    ).toHaveLength(1)
    expect(search(db, { types: ['itme', 'unrecognized'] })).toEqual({
      records: [],
      coverage: {
        status: 'missing',
        domains: [
          { type: 'itme', status: 'missing' },
          { type: 'unrecognized', status: 'missing' }
        ]
      },
      unknownTypes: ['itme', 'unrecognized'],
      suggestions: { types: { itme: ['item'] } }
    })
    expect(coverage(db, { types: ['item', 'unrecognized'] }).importCommand).toBeDefined()
    expect(coverage(db, { types: ['npc', 'unrecognized'] }).importCommand).toBeUndefined()
    expect(coverage(db, { types: ['Items'], coverage: 'full' }).domains).toMatchObject([
      { type: 'item', status: 'missing', missing: [{ id: 'client' }] }
    ])
    expect(coverage(db, { types: ['Items'], coverage: 'compact' }).domains).toEqual([
      { type: 'item', status: 'missing' }
    ])
    expect(search(db, { query: 'Orb', coverage: 'compact' }).coverage).toMatchObject({
      status: 'partial',
      domains: [{ type: 'game-object', status: 'loaded' }],
      domainCounts: { loaded: 2, partial: 0, missing: 1 }
    })
    expect(coverage(db, { coverage: 'full' }).domains).toHaveLength(3)
    expect(coverage(db)).toMatchObject({
      domains: [],
      domainCounts: { loaded: 2, partial: 0, missing: 1 }
    })
  })

  it('suggests nearby relations for the requested record and direction', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'quest', '1', 'Report to the King')
    add(writer, 'item', '1', 'Royal Gift')
    writer.link({
      fromType: 'quest',
      fromId: '1',
      relation: 'reward',
      toType: 'item',
      toId: '1',
      source: 'fixture'
    })
    writer.link({
      fromType: 'quest',
      fromId: '1',
      relation: 'choice-reward',
      toType: 'item',
      toId: '1',
      source: 'fixture'
    })

    expect(relationships(db, { type: 'Quests', id: '1', relation: 'rewrad' })).toMatchObject({
      links: [],
      relationshipStatus: 'unknown',
      suggestions: { relation: ['reward'] }
    })
    expect(
      relationships(db, { type: 'quest', id: '1', relation: 'rewrad', direction: 'incoming' })
        .suggestions
    ).toBeUndefined()
    expect(relationships(db, { type: 'quest', id: '1', relation: 'reward' }).links).toHaveLength(1)
    expect(
      relationships(db, { type: 'quest', id: '1', relation: ' Choice_Reward ' })
    ).toMatchObject({
      links: [],
      relationshipStatus: 'unknown',
      suggestions: { relation: ['choice-reward'] }
    })
  })
})
