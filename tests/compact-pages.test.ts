import { relationships } from '../src/query.ts'
import { createLookup } from '../src/server.ts'
import { itemSources } from '../src/services.ts'
import { createWriter } from '../src/storage.ts'
import { createWorldRowWriter } from '../src/world-records.ts'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vite-plus/test'

test('compact links preserve missing targets, counts, evidence and brief cursors', () => {
  using db = new DatabaseSync(':memory:')
  const writer = createWriter(db)
  const spell = { type: 'spell', id: '1' }
  writer.record({ ...spell, name: 'Smelt', source: 'spells', locator: 'row1' })
  writer.record({ type: 'item', id: '2', name: 'Copper', source: 'items', locator: 'row2' })
  for (const toId of ['2', '3', '4']) {
    writer.link({
      fromType: 'spell',
      fromId: '1',
      relation: 'reagent',
      toType: 'item',
      toId,
      source: 'spells',
      detail: { count: 2, locator: 'row1' }
    })
  }
  const args = { ...spell, limit: 2 }
  const lookup = createLookup(db)
  const { nextCursor } = relationships(db, args)
  expect(nextCursor).toBeDefined()
  expect(lookup({ op: 'links', ...args, view: 'compact' }, 0)).toMatchObject({
    nextCursor,
    links: {
      common: {
        direction: 'outgoing',
        relation: 'reagent',
        type: 'item',
        count: 2,
        source: 'spells',
        locator: 'row1'
      },
      columns: ['id', 'name', 'available'],
      rows: [
        ['2', 'Copper', null],
        ['3', null, false]
      ]
    }
  })
  expect(lookup({ op: 'links', ...args, cursor: nextCursor }, 1)).toMatchObject({
    links: [{ id: '4', available: false }]
  })
})

test('compact loot retains quest flags, nested references and source locators', () => {
  using db = new DatabaseSync(':memory:')
  const write = createWorldRowWriter(createWriter(db))
  write('item_template', { entry: 42, name: 'Cloth' })
  write('creature_template', { entry: 1, name: 'Keeper', lootid: 1 })
  write('creature_loot_template', { Entry: 1, Item: 42, QuestRequired: 1 })
  write('reference_loot_template', { Entry: 12, Item: 42 })
  write('creature_loot_template', { Entry: 1, Item: 1, Reference: 12 })
  const lookup = createLookup(db)
  const [direct, indirect] = itemSources(db, { id: '42' }).sources
  expect(lookup({ op: 'sources', id: '42', view: 'compact' }, 0)).toMatchObject({
    status: 'known',
    coverage: { status: 'partial' },
    sources: {
      common: {
        kind: 'creature-drop',
        ownerId: '1',
        ownerName: 'Keeper',
        ownerType: 'npc',
        source: direct.ownerEvidence.source,
        locator: direct.ownerEvidence.locator
      },
      columns: ['pathSource', 'pathLocator', 'questRequired', 'path'],
      rows: [
        [direct.path[0].source, direct.path[0].locator, true, null],
        [null, null, null, indirect.path.map(({ source, locator }) => ({ source, locator }))]
      ]
    }
  })
  expect(lookup({ op: 'sources', id: '0', view: 'compact' }, 1)).toMatchObject({
    status: 'missing-entity',
    sources: { common: {}, columns: [], rows: [] }
  })
})
