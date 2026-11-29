import { coverage, detail, relationships, search } from '../src/query.ts'
import { createWriter } from '../src/storage.ts'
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

  it('treats name characters that are special to SQL patterns as literal text', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'item', '1', 'Rune[?]*')
    add(writer, 'item', '2', 'Rune[?]* Stone')
    add(writer, 'item', '3', 'An Old Rune[?]*')
    add(writer, 'item', '4', 'Rune? Imitation')
    add(writer, 'item', '5', 'Rune* Imitation')

    expect(search(db, { query: 'Rune[?]*' }).records.map(({ id }) => id)).toEqual(['1', '2', '3'])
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
    expect(coverage(db, { types: ['Items'] }).domains).toMatchObject([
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
    expect(coverage(db).domains).toHaveLength(3)
    expect(coverage(db, { coverage: 'compact' }).domains).toEqual([])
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
  })
})
