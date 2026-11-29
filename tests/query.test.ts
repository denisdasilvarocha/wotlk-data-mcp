import { coverage, detail, relationships, search } from '../src/query.ts'
import { createWriter } from '../src/storage.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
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

    const compact = detail(db, { type: 'npc', id: '7' })
    expect(compact.record).toEqual({
      type: 'npc',
      id: '7',
      name: 'Swordsmith',
      source: 'npc',
      locator: 'npc:7'
    })
    expect(compact).not.toHaveProperty('source')
    expect(detail(db, { type: 'npc', id: '7', view: 'compact' })).toEqual(compact)
    expect(detail(db, { type: 'npc', id: '7', view: 'full' })).toMatchObject({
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

  it('pages crafted equipment across name tiers and keeps spell evidence with its item', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    const gear = {
      inventoryType: 8,
      armorSubclass: 1,
      itemLevel: 226,
      requiredLevel: 80,
      quality: 4
    }
    const filters = { inventoryType: 8, minItemLevel: 226, acquisitionMethod: 'craft' } as const
    for (const [id, name] of [
      ['1', 'Boots'],
      ['2', 'Boots of Light'],
      ['3', 'Dark Boots']
    ]) {
      add(writer, 'item', id, name, gear)
      writer.link({
        fromType: 'spell',
        fromId: '900',
        relation: 'creates-item',
        toType: 'item',
        toId: id,
        source: 'dbc:Spell.dbc'
      })
    }
    writer.record({
      type: 'spell',
      id: '900',
      name: 'Sew Boots',
      source: 'dbc:Spell.dbc',
      locator: 'Spell.dbc#row=76'
    })
    writer.link({
      fromType: 'spell',
      fromId: '901',
      relation: 'creates-item',
      toType: 'item',
      toId: '1',
      source: 'dbc:Spell.dbc'
    })
    add(writer, 'item', '4', 'Boots', gear)
    add(writer, 'item', '5', 'Boots', { ...gear, inventoryType: 5 })
    writer.link({
      fromType: 'spell',
      fromId: '900',
      relation: 'creates-item',
      toType: 'item',
      toId: '5',
      source: 'dbc:Spell.dbc'
    })
    const args = { query: 'Boots', filters, limit: 1 }
    const first = search(db, args)
    expect(first.records).toMatchObject([
      {
        id: '1',
        source: 'item',
        locator: 'item:1',
        craftingSpells: [
          { id: '900', name: 'Sew Boots', source: 'dbc:Spell.dbc', locator: 'Spell.dbc#row=76' },
          { id: '901' }
        ]
      }
    ])
    expect(first.records[0].craftingSpells?.[1]).toEqual({ id: '901' })
    const second = search(db, { ...args, cursor: first.nextCursor })
    const third = search(db, { ...args, cursor: second.nextCursor })
    expect([second.records[0].id, third.records[0].id, third.nextCursor]).toEqual([
      '2',
      '3',
      undefined
    ])
    expect(() =>
      search(db, {
        ...args,
        filters: { ...filters, acquisitionMethod: 'quest' },
        cursor: first.nextCursor
      })
    ).toThrow(/cursor/i)
    expect(search(db, { query: 'Bootz', filters }).suggestions?.records).toEqual([
      { type: 'item', id: '1', name: 'Boots' }
    ])
    expect(() => search(db, { filters, types: ['spell'] })).toThrow(/item record type/)
    expect(() => search(db, { filters: { inventoryType: -1 } })).toThrow(/nonnegative/)
    expect(search(db, { query: '1' }).records[0]).not.toHaveProperty('craftingSpells')
    for (const [type, id, direction] of [
      ['item', '1', 'incoming'],
      ['spell', '900', 'outgoing']
    ]) {
      expect(relationships(db, { type, id, relation: 'creates-item' }).links[0]).toMatchObject({
        direction,
        source: 'dbc:Spell.dbc',
        locator: 'Spell.dbc#row=76'
      })
    }
  })

  it('filters by known acquisition links and does not infer loot ownership from a table ID', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    const write = createWorldRowWriter(writer)
    for (const id of ['1', '2', '3', '4', '5']) {
      add(writer, 'item', id, `Item ${id}`)
    }
    write('creature_template', { entry: 20, name: 'Keeper', lootid: 100 })
    write('reference_loot_template', { Entry: 40, Item: 1, GroupId: 1 })
    write('reference_loot_template', { Entry: 40, Item: 2, GroupId: 2 })
    write('creature_loot_template', { Entry: 100, Item: 1, Reference: 40, GroupId: 1 })
    write('creature_loot_template', { Entry: 20, Item: 3 })
    for (const [fromType, relation, toId] of [
      ['npc', 'sells', '4'],
      ['quest', 'sells', '1'],
      ['quest', 'choice-reward', '3'],
      ['quest', 'guaranteed-reward', '5'],
      ['quest', 'required-item', '2']
    ]) {
      writer.link({ fromType, fromId: '20', relation, toType: 'item', toId, source: 'world' })
    }
    for (const [method, ids] of [
      ['loot', ['1']],
      ['vendor', ['4']],
      ['quest', ['3', '5']]
    ] as const) {
      expect(
        search(db, { filters: { acquisitionMethod: method } }).records.map((r) => r.id)
      ).toEqual(ids)
    }
    writer.source(source('dbc:Spell.dbc', ['spell'], { status: 'skipped' }))
    const empty = search(db, { filters: { acquisitionMethod: 'craft' } })
    expect(empty.records).toEqual([])
    expect(empty.coverage.status).toBe('partial')
    expect(empty.coverage.domains).toContainEqual({ type: 'spell', status: 'missing' })
  })

  it('restricts numeric spell rank to the client rank label and includes row provenance', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    add(writer, 'spell', '133', 'Fireball', { NameSubtext_lang: 'Rank 1' })
    add(writer, 'spell', '143', 'Fireball', { NameSubtext_lang: 'Rank 2' })
    add(writer, 'spell', '999', 'Fireball')
    add(writer, 'item', '133', 'Fireball', { NameSubtext_lang: 'Rank 1' })
    expect(
      search(db, { query: 'Fireball', match: 'exact', filters: { spellRank: 1 } }).records
    ).toEqual([
      {
        type: 'spell',
        id: '133',
        name: 'Fireball',
        summary: { NameSubtext_lang: 'Rank 1' },
        source: 'spell',
        locator: 'spell:133'
      }
    ])
    expect(
      search(db, { query: 'Firball', filters: { spellRank: 2 } }).suggestions?.records
    ).toEqual([{ type: 'spell', id: '143', name: 'Fireball' }])
    expect(() => search(db, { filters: { spellRank: 0 } })).toThrow(/positive integer/)
    expect(() => search(db, { filters: { spellRank: 1, quality: 3 } })).toThrow(
      /cannot be combined/
    )
    expect(() => search(db, { types: ['item'], filters: { spellRank: 1 } })).toThrow(
      /spell record type/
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
    expect(relationships(db, { type: 'item', id: '4', view: 'summary' })).toMatchObject({
      groups: [{ direction: 'incoming', relation: 'reward', relatedType: 'quest', count: 2 }],
      recordAvailable: false,
      relationshipStatus: 'known'
    })
    expect(relationships(db, { ...key, view: 'summary', direction: 'outgoing' }).groups).toEqual([
      { direction: 'outgoing', relation: 'reward', relatedType: 'item', count: 2 }
    ])
    expect(relationships(db, { ...key, view: 'summary', relation: 'rewrad' })).toMatchObject({
      groups: [],
      recordAvailable: true,
      relationshipStatus: 'unknown',
      suggestions: { relation: ['reward'] }
    })
    expect(() => relationships(db, { ...key, view: 'summary', limit: 1 })).toThrow(/summary/i)
    expect(() => relationships(db, { ...key, view: 'summary', cursor: first.nextCursor })).toThrow(
      /summary/i
    )
  })

  it('returns a reagent link locator from the originating spell even when the item is unavailable', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    writer.record({
      type: 'spell',
      id: '2330',
      name: 'Minor Healing Potion',
      source: 'dbc:Spell.dbc',
      locator: 'Spell.dbc#2330'
    })
    writer.link({
      fromType: 'spell',
      fromId: '2330',
      relation: 'reagent',
      toType: 'item',
      toId: '2447',
      source: 'dbc:Spell.dbc',
      detail: { count: 1 }
    })
    expect(relationships(db, { type: 'spell', id: '2330' }).links).toMatchObject([
      {
        locator: 'Spell.dbc#2330',
        direction: 'outgoing',
        targetAvailable: false,
        detail: { count: 1 }
      }
    ])
    expect(relationships(db, { type: 'item', id: '2447' }).links).toMatchObject([
      { locator: 'Spell.dbc#2330', direction: 'incoming', record: { name: 'Minor Healing Potion' } }
    ])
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
    expect(detail(db, { type: 'quest', id: '9', coverage: 'full' })).toMatchObject({
      record: null,
      coverage: {
        status: 'missing',
        importCommand: expect.stringContaining('--world SQL'),
        domains: [{ type: 'quest', missing: [{ id: 'world', input: 'world' }] }]
      }
    })
    expect(search(db, { types: ['spell', 'quest'], coverage: 'full' }).coverage).toMatchObject({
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
    expect(coverage(db, { coverage: 'full' }).domains).toEqual([
      { type: 'quest', status: 'missing' },
      { type: 'spell', status: 'partial' },
      { type: 'title', status: 'loaded' }
    ])
    expect(coverage(db, { includeSources: true }).sources).toContainEqual(
      expect.objectContaining({ id: 'operational', types: [] })
    )
  })

  it('keyset-pages scoped source inventory with all original types and rejects foreign cursors', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    writer.source(source('z', ['item']))
    writer.source(source('b', ['npc']))
    writer.source(source('a', ['npc', 'item']))
    writer.source(source('c', ['item'], { status: 'skipped', reason: 'Unverified' }))
    const args = { types: ['Items'], includeSources: true, limit: 1 }
    const first = coverage(db, args)
    expect(first.sources).toEqual([source('a', ['item', 'npc'])])
    expect(first.domains).toEqual([{ type: 'item', status: 'partial' }])
    expect(first.nextCursor).toBeDefined()
    writer.source(source('0', ['item']))
    const second = coverage(db, { ...args, types: ['item'], cursor: first.nextCursor, limit: 2 })
    expect(second.sources).toEqual([
      source('c', ['item'], { status: 'skipped', reason: 'Unverified' }),
      source('z', ['item'])
    ])
    expect(second.domains).toEqual([])
    expect(second.domainCounts).toEqual({ loaded: 0, missing: 0, partial: 1 })
    expect(second.nextCursor).toBeUndefined()
    expect(() => coverage(db, { ...args, types: ['npc'], cursor: first.nextCursor })).toThrow(
      /cursor/i
    )
    expect(() => coverage(db, { ...args, coverage: 'full', cursor: first.nextCursor })).toThrow(
      /cursor/i
    )
    expect(() => coverage(db, { cursor: first.nextCursor })).toThrow(/includeSources/)
    expect(() => coverage(db, { limit: 20 })).toThrow(/includeSources/)
    expect(() => coverage(db, { ...args, limit: 101 })).toThrow(/limit/i)
    using otherDb = new DatabaseSync(':memory:')
    createWriter(otherDb).source(source('a', ['npc']))
    expect(() => coverage(otherDb, { ...args, cursor: first.nextCursor })).toThrow(/cursor/i)
  })

  it('bounds unscoped inventories by default without losing source-only entries', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    for (let index = 20; index >= 0; index--) {
      writer.source(source(String(index).padStart(2, '0'), []))
    }
    const first = coverage(db, { includeSources: true })
    expect(first.sources).toHaveLength(20)
    expect(first.sources?.at(-1)?.id).toBe('19')
    expect(first.nextCursor).toBeDefined()
    const last = coverage(db, { includeSources: true, cursor: first.nextCursor })
    expect(last.sources).toEqual([source('20', [])])
    expect(last.nextCursor).toBeUndefined()
    expect(last.domains).toEqual([])
  })
})
