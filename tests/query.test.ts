import { coverage, detail, relationships, search } from '../src/query.ts'
import { createWriter } from '../src/storage.ts'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vite-plus/test'

import type { CatalogWriter, Source } from '../src/catalog-types.ts'

function source(id: string, types: string[], fields: Partial<Source> = {}): Source {
  return {
    id,
    revision: 'test-revision',
    build: 12340,
    input: id,
    sha256: 'checksum',
    redistribution: 'local',
    purpose: 'test fixture',
    status: 'loaded',
    rows: 0,
    types,
    ...fields
  }
}

function add(
  writer: CatalogWriter,
  type: string,
  id: string,
  name: string,
  summary?: Record<string, unknown>
): void {
  writer.record({
    type,
    id,
    name,
    source: type,
    locator: `${type}:${id}`,
    summary,
    detail: { documented: true }
  })
}

describe('SQLite catalog queries', () => {
  it('resolves typed IDs and preserves duplicate names across pages', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'item', '7', 'Light Sword')
    add(writer, 'item', '8', 'Light Sword')
    add(writer, 'npc', '7', 'Swordsmith')
    writer.source(source('item', ['item'], { rows: 2 }))
    writer.source(source('npc', ['npc'], { rows: 1 }))

    expect(detail(db, { type: 'npc', id: '7' })).toMatchObject({
      record: { name: 'Swordsmith', detail: { documented: true }, locator: 'npc:7' },
      source: { id: 'npc', revision: 'test-revision', build: 12340 }
    })
    expect(detail(db, { type: 'item', id: '7' }).record?.name).toBe('Light Sword')
    expect(search(db, { query: '7' }).records).toEqual([
      { type: 'item', id: '7', name: 'Light Sword' },
      { type: 'npc', id: '7', name: 'Swordsmith' }
    ])

    const first = search(db, { limit: 1 })
    expect(first.records).toEqual([{ type: 'item', id: '7', name: 'Light Sword' }])
    expect(first.nextCursor).toBeDefined()
    const second = search(db, { limit: 1, cursor: first.nextCursor })
    expect(second.records.map((row) => row.id)).toEqual(['8'])
    expect(second.nextCursor).toBeDefined()
    const third = search(db, { limit: 1, cursor: second.nextCursor })
    expect(third.records).toEqual([{ type: 'npc', id: '7', name: 'Swordsmith' }])
    expect(third.nextCursor).toBeUndefined()

    const ranked = search(db, { query: ' sword ', limit: 1 })
    expect(ranked.records[0].type).toBe('npc')
    expect(ranked.nextCursor).toBeDefined()
    expect(
      search(db, { query: 'SWORD', cursor: ranked.nextCursor }).records.map((row) => row.id)
    ).toEqual(['7', '8'])
    expect(() => search(db, { query: 'Swordsmith', cursor: ranked.nextCursor })).toThrow(
      /invalid cursor/i
    )
    expect(() => search(db, { cursor: 'not-a-cursor' })).toThrow(/invalid cursor/i)
    expect(() => search(db, { limit: 101 })).toThrow(/limit/i)
    expect(() => add(writer, 'item', '7', 'Different')).toThrow(/unique constraint/i)
    expect(detail(db, { type: 'item', id: '7' }).record?.name).toBe('Light Sword')
  })

  it('combines explicit item levels and searches qualified offsets', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'item', '1', 'Gloves of Haste', {
      quality: 4,
      armorSubclass: 2,
      requiredLevel: 80,
      itemLevel: 213
    })
    add(writer, 'item', '2', 'Gloves of Agility', {
      quality: 4,
      armorSubclass: 2,
      requiredLevel: 70,
      itemLevel: 140
    })
    add(writer, 'item', '3', 'Gloves of Defense', {
      quality: 4,
      armorSubclass: 4,
      requiredLevel: 80,
      itemLevel: 213
    })
    add(writer, 'item', '4', 'Polished Blade', {
      quality: 4,
      class: 2,
      subclass: 2,
      requiredLevel: 80,
      itemLevel: 213
    })
    add(writer, 'item', '5', 'Gloves of Renewal', {
      quality: 3,
      armorSubclass: 2,
      requiredLevel: 80,
      itemLevel: 213
    })
    add(writer, 'offset', 'CGUnit::Flags', 'Flags', { subsystem: 'units', kind: 'field' })
    add(writer, 'offset', 'CGObject::Flags', 'Flags', { subsystem: 'objects', kind: 'field' })

    const matches = search(db, {
      filters: { quality: 4, armorSubclass: 2, minRequiredLevel: 80, maxItemLevel: 220 }
    })
    expect(matches.records.map((row) => row.id)).toEqual(['1'])
    expect(search(db, { query: 'CGUnit::Flags' }).records.map((row) => row.id)).toEqual([
      'CGUnit::Flags'
    ])
    expect(
      search(db, { query: 'flags', filters: { subsystem: 'Objects' } }).records.map((row) => row.id)
    ).toEqual(['CGObject::Flags'])
    const filters = { quality: 4, vendor: true }
    expect(() => search(db, { filters })).toThrow(/unsupported filter/i)
    expect(() => search(db, { types: ['npc'], filters: { quality: 2 } })).toThrow(
      /require the item/i
    )
    expect(() => search(db, { filters: { minItemLevel: 220, maxItemLevel: 180 } })).toThrow(
      /minItemLevel/
    )
  })

  it('paginates link context and can reverse links from an unavailable target', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    writer.link({
      fromType: 'quest',
      fromId: '5',
      relation: 'reward',
      toType: 'item',
      toId: '4',
      source: 'quest',
      detail: { kind: 'guaranteed' }
    })
    writer.link({
      fromType: 'quest',
      fromId: '5',
      relation: 'reward',
      toType: 'item',
      toId: '4',
      source: 'quest',
      detail: { kind: 'choice' }
    })
    add(writer, 'quest', '5', 'A Good Quest')
    writer.source(source('quest', ['quest'], { rows: 1 }))
    writer.source(
      source('item', ['item'], { status: 'missing', reason: 'Supply the world SQL dump' })
    )

    const key = { type: 'quest', id: '5' }
    const first = relationships(db, { ...key, direction: 'outgoing', relation: 'reward', limit: 1 })
    expect(first.links).toMatchObject([
      {
        toType: 'item',
        toId: '4',
        detail: { kind: 'guaranteed' },
        targetAvailable: false,
        record: null
      }
    ])
    expect(first.coverage.status).toBe('partial')
    expect(first.nextCursor).toBeDefined()
    const next = relationships(db, {
      ...key,
      direction: 'outgoing',
      relation: 'reward',
      cursor: first.nextCursor
    })
    expect(next.links).toMatchObject([{ detail: { kind: 'choice' } }])
    expect(next.nextCursor).toBeUndefined()
    expect(() =>
      relationships(db, { ...key, direction: 'incoming', cursor: first.nextCursor })
    ).toThrow(/invalid cursor/i)

    const reverse = relationships(db, { type: 'item', id: '4' })
    expect(reverse.recordAvailable).toBe(false)
    expect(reverse.links).toHaveLength(2)
    expect(reverse.links[0]).toMatchObject({
      direction: 'incoming',
      targetAvailable: false,
      fromAvailable: true,
      record: { id: '5', type: 'quest', name: 'A Good Quest' }
    })
    expect(relationships(db, { ...key, relation: 'acquisition' })).toMatchObject({
      links: [],
      relationshipStatus: 'unknown'
    })
  })

  it('distinguishes empty loaded searches, missing inputs, and skipped inputs', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    writer.source(source('spell', ['spell']))
    writer.source(
      source('world', ['quest'], { status: 'missing', reason: 'Supply the world SQL dump' })
    )
    writer.source(
      source('conditions', ['spell'], { status: 'skipped', reason: 'Schema unverified' })
    )
    writer.source(source('operational', [], { status: 'skipped', reason: 'Server operations' }))
    writer.source(source('titles', ['title']))

    expect(search(db, { query: 'Nothing', types: ['title'] })).toEqual({
      records: [],
      coverage: { status: 'loaded', domains: [{ type: 'title', status: 'loaded' }] }
    })
    expect(detail(db, { type: 'quest', id: '9' })).toMatchObject({
      record: null,
      coverage: {
        status: 'missing',
        importCommand: expect.stringContaining('--world SQL'),
        domains: [{ type: 'quest', missing: [{ id: 'world', input: 'world' }] }]
      }
    })
    expect(search(db, { types: ['spell', 'quest'] }).coverage).toMatchObject({
      status: 'partial',
      domains: [
        { type: 'quest', status: 'missing' },
        {
          type: 'spell',
          status: 'partial',
          missing: [{ id: 'conditions', status: 'skipped', reason: 'Schema unverified' }]
        }
      ]
    })
    expect(coverage(db).domains).toEqual([
      { type: 'quest', status: 'missing' },
      { type: 'spell', status: 'partial' },
      { type: 'title', status: 'loaded' }
    ])
    expect(coverage(db, { includeSources: true }).sources).toContainEqual(
      expect.objectContaining({ id: 'operational', types: [] })
    )
  })
})
